-- This is the only module that should know the eventual in-game model structure.
-- Keep the bridge and web protocol unchanged when the physical implementation is added.

local HardwareDriver = {}
local hiddenOccupationParts = setmetatable({}, { __mode = "k" })
local SignalController = require(script.Parent.SignalController)
local CollectionService = game:GetService("CollectionService")
local PhysicsService = game:GetService("PhysicsService")

local COMPONENT_TYPE_ATTRIBUTE = "JOPComponentType"
local OCCUPIED_ATTRIBUTE = "JOPOccupied"
local TRAVERSAL_STATE_ATTRIBUTE = "JOPTraversalState"
local CONTROL_SLOT_ATTRIBUTE = "JOPControlSlot"
local POSITION_ATTRIBUTE = "JOPPosition"
local SIGNAL_STATE_ATTRIBUTE = "JOPResolvedSignalState"
local SIGNAL_FAMILY_ATTRIBUTE = "JOPResolvedSignalFamily"
local SIGNAL_CHANGED_AT_ATTRIBUTE = "JOPResolvedSignalChangedAt"
local SIGNAL_PIECE_ID_ATTRIBUTE = "JOPResolvedSignalPieceId"
local SIGNAL_TEXT_ATTRIBUTE = "JOPResolvedSignalText"
local SWITCH_STATE_ATTRIBUTE = "JOPResolvedSwitchState"
local SWITCH_PIECE_ID_ATTRIBUTE = "JOPResolvedSwitchPieceId"
local LEVEL_CROSSING_ACTIVE_ATTRIBUTE = "JOPResolvedLevelCrossingActive"
local LEVEL_CROSSING_CHANGED_AT_ATTRIBUTE = "JOPResolvedLevelCrossingChangedAt"
local LEVEL_CROSSING_RED_UNTIL_ATTRIBUTE = "JOPResolvedLevelCrossingRedUntil"
local LEVEL_CROSSING_WHITE_ENABLED_AT_ATTRIBUTE = "JOPResolvedLevelCrossingWhiteEnabledAt"
local LEVEL_CROSSING_BARRIER_TARGET_ATTRIBUTE = "JOPResolvedLevelCrossingBarrierTarget"
local LEVEL_CROSSING_BARRIER_START_AT_ATTRIBUTE = "JOPResolvedLevelCrossingBarrierStartAt"
local LEVEL_CROSSING_BARRIER_DURATION_ATTRIBUTE = "JOPResolvedLevelCrossingBarrierDuration"
local SIGNAL_COMPONENT_TAG = "JOPSignalComponent"
local LEVEL_CROSSING_COMPONENT_TAG = "JOPLevelCrossingComponent"

local SIGNAL_COMPONENT_TYPES = {
	signal = true,
	signalHead = true,
}

local SWITCH_COMPONENT_TYPES = {
	switch = true,
	switchMotor = true,
	switchFeedback = true,
}

local LEVEL_CROSSING_COMPONENT_TYPES = {
	levelCrossing = true,
	levelcrossing = true,
}

local COUNTERS_GROUP_NAME = "Counters"
local OCCUPANCY_INFLATION = Vector3.new(1, 1, 1)
local OCCUPANCY_CLEAR_SETTLE_SECONDS = 0.5
local OCCUPANCY_RECONCILE_SECONDS = 2

local switchVisualStateByInstance = setmetatable({}, { __mode = "k" })
local levelCrossingActiveByInstance = setmetatable({}, { __mode = "k" })
local levelCrossingStateByInstance = setmetatable({}, { __mode = "k" })

local function push(target, value)
	target[#target + 1] = value
end

local function formatMotorPositions(alignment)
	if type(alignment) ~= "table" or type(alignment.motorPositions) ~= "table" then
		return "none"
	end

	local fragments = {}
	for _, slot in ipairs({ "main", "upper", "lower" }) do
		local value = alignment.motorPositions[slot]
		if value ~= nil then
			push(fragments, string.format("%s=%s", slot, tostring(value)))
		end
	end

	if #fragments == 0 then
		return "none"
	end

	return table.concat(fragments, ", ")
end

local function ensureCountersCollisionGroup()
	if not PhysicsService:IsCollisionGroupRegistered(COUNTERS_GROUP_NAME) then
		warn("[JOP] Creating missing collision group: " .. COUNTERS_GROUP_NAME)
		PhysicsService:RegisterCollisionGroup(COUNTERS_GROUP_NAME)
	end
end

local function isSignalState(state)
	return type(state) == "table" and type(state.groups) == "table" and type(state.groups.signal) == "table"
end

local function isOccupationState(state)
	return type(state) == "table" and type(state.groups) == "table" and type(state.groups.occupation) == "table"
end

local function isSwitchState(state)
	return type(state) == "table" and type(state.switchAlignment) == "table"
end

local function normalizeComponentType(value)
	if type(value) ~= "string" then
		return nil
	end
	return string.gsub(string.lower(value), "%s+", "")
end

local function findNamedBaseParts(instance, targetName)
	local parts = {}

	local function visit(candidate)
		if candidate:IsA("BasePart") and candidate.Name == targetName then
			push(parts, candidate)
		end
	end

	visit(instance)
	for _, descendant in ipairs(instance:GetDescendants()) do
		visit(descendant)
	end

	return parts
end

local function hasNamedBasePart(instance, targetName)
	if not instance then
		return false
	end

	local success, result = pcall(function()
		local candidate = instance:FindFirstChild(targetName, true)
		return candidate ~= nil and candidate:IsA("BasePart")
	end)

	return success and result == true
end

local function setPartsActive(parts, active)
	for _, part in ipairs(parts) do
		if hiddenOccupationParts[part] then continue end
		part.Transparency = active and 0 or 1
		part.CanCollide = active
	end
end

local function setAllBasePartsActive(instance, active)
	local function visit(candidate)
		if candidate:IsA("BasePart") then
			if hiddenOccupationParts[candidate] then return end
			candidate.Transparency = active and 0 or 1
			candidate.CanCollide = active
		end
	end

	visit(instance)
	for _, descendant in ipairs(instance:GetDescendants()) do
		visit(descendant)
	end
end

local function isSensorPart(part)
	return typeof(part) == "Instance"
		and part:IsA("BasePart")
		and string.find(string.lower(part.Name), "vehiclesensor", 1, true) ~= nil
end

local function getSwitchVisualGroups(instance)
	return {
		ONE = findNamedBaseParts(instance, "ONE"),
		TWO = findNamedBaseParts(instance, "TWO"),
		THREE = findNamedBaseParts(instance, "THREE"),
	}
end

local function getSwitchVisualVariantForState(traversableState)
	if traversableState == "blTbr" or traversableState == "tlTtrAblTbr" then
		return "ONE"
	end
	if traversableState == "blTtr" then
		return "TWO"
	end
	if traversableState == "blTmr" then
		return "THREE"
	end
	return nil
end

local function applySwitchVisualState(instance, traversableState)
	local visualGroups = getSwitchVisualGroups(instance)
	if #visualGroups.ONE == 0 and #visualGroups.TWO == 0 and #visualGroups.THREE == 0 then
		return
	end

	local targetVariant = getSwitchVisualVariantForState(traversableState)
	if not targetVariant then
		return
	end

	local lastState = switchVisualStateByInstance[instance]
	if lastState and lastState.targetVariant == targetVariant then
		return
	end

	local generation = lastState and lastState.generation + 1 or 1
	switchVisualStateByInstance[instance] = {
		targetVariant = targetVariant,
		generation = generation,
	}

	setAllBasePartsActive(instance, true)

	local currentState = switchVisualStateByInstance[instance]
	if not currentState or currentState.generation ~= generation then
		return
	end

	for variantName, parts in pairs(visualGroups) do
		setPartsActive(parts, variantName == targetVariant)
	end
end

local function addOccupationSection(sections, parts, traversalState)
	if #parts == 0 then
		return
	end

	-- Multiple physical part groups can represent one logical traversal (the
	-- extended switch middle route is the important case). Observe them as one
	-- section so one clear group cannot overwrite another group that is still
	-- occupied under the same backend occupation key.
	for _, section in ipairs(sections) do
		if section.traversalState == traversalState then
			for _, part in ipairs(parts) do
				push(section.parts, part)
			end
			return
		end
	end

	push(sections, {
		parts = parts,
		traversalState = traversalState,
	})
end

local function buildOccupationSections(instance)
	local sections = {}

	local occupancyParts = findNamedBaseParts(instance, "Occupancy")
	if #occupancyParts > 0 then
		addOccupationSection(sections, occupancyParts, nil)
		return sections
	end

	local crossoverLower = findNamedBaseParts(instance, "Lower")
	local crossoverDiagonal = findNamedBaseParts(instance, "Diagonal")
	local crossoverUpper = findNamedBaseParts(instance, "Upper")
	if #crossoverLower > 0 and #crossoverUpper > 0 then
		addOccupationSection(sections, crossoverLower, "b")
		addOccupationSection(sections, crossoverDiagonal, "blTtr")
		addOccupationSection(sections, crossoverUpper, "t")
		return sections
	end

	local lowerStraight = findNamedBaseParts(instance, "LowerStraight")
	local lowerDiagonal = findNamedBaseParts(instance, "LowerDiagonal")
	local upperStraight = findNamedBaseParts(instance, "UpperStraight")
	local upperDiagonal = findNamedBaseParts(instance, "UpperDiagonal")
	if
		#lowerStraight > 0
		or #lowerDiagonal > 0
		or #upperStraight > 0
		or #upperDiagonal > 0
	then
		addOccupationSection(sections, lowerStraight, "blTbr")
		addOccupationSection(sections, lowerDiagonal, "blTmr")
		addOccupationSection(sections, upperStraight, "blTmr")
		addOccupationSection(sections, upperDiagonal, "blTtr")
		return sections
	end

	local straightParts = findNamedBaseParts(instance, "Straight")
	local diagonalParts = findNamedBaseParts(instance, "Diagonal")
	if #straightParts > 0 or #diagonalParts > 0 then
		addOccupationSection(sections, straightParts, "blTbr")
		-- The JOP occupation projection renders a single-switch diagonal as `t`,
		-- so reports must use the same value for reservation release to match.
		addOccupationSection(sections, diagonalParts, "t")
	end

	return sections
end

local function sampleSectionOccupied(section)
	local touchingParts = {}
	local params = section.queryParams
	if not params then
		params = OverlapParams.new()
		params.CollisionGroup = COUNTERS_GROUP_NAME
		params.RespectCanCollide = false
		section.queryParams = params
	end

	for _, block in ipairs(section.parts) do
		if block.Parent then
			params.FilterType = Enum.RaycastFilterType.Exclude
			params.FilterDescendantsInstances = { block }

			local parts = workspace:GetPartBoundsInBox(
				block.CFrame,
				block.Size + OCCUPANCY_INFLATION,
				params
			)

			local candidates = {}
			for _, part in ipairs(parts) do
				if isSensorPart(part) then table.insert(candidates, part) end
			end
			if #candidates > 0 then
				-- A curved union's bounding box includes space outside the track.
				-- Keep the cheap broad phase, but confirm actual collision geometry.
				params.FilterType = Enum.RaycastFilterType.Include
				params.FilterDescendantsInstances = candidates
				for _, part in ipairs(workspace:GetPartsInPart(block, params)) do
					touchingParts[part] = true
				end
			end
		end
	end

	return next(touchingParts) ~= nil, touchingParts
end

-- Keep the last measured direction through stops; a stationary spawn has no
-- invented direction. This affects identification only, never interlocking.
local lastTravelDirections = setmetatable({}, { __mode = "k" })
local lastSensorPositions = setmetatable({}, { __mode = "k" })
local function reportSectionOccupiedChange(section, report, occupied)
	local vehicles = {}
	for sensor in pairs(section.touchCounts or {}) do
		local sensorId = sensor:GetAttribute("JOPVehicleSensorId")
		if type(sensorId) ~= "string" then continue end
		local velocity = sensor.AssemblyLinearVelocity
		local previousPosition = lastSensorPositions[sensor]
		if velocity.Magnitude > 0.2 then
			lastTravelDirections[sensor] = velocity.Unit
		elseif previousPosition and (sensor.Position - previousPosition).Magnitude > 0.2 then
			-- Pivot/CFrame-driven trains may move with zero assembly velocity.
			lastTravelDirections[sensor] = (sensor.Position - previousPosition).Unit
		end
		lastSensorPositions[sensor] = sensor.Position
		local direction = lastTravelDirections[sensor]
		local distance
		if direction then
			for _, block in ipairs(section.parts) do
				local value = (sensor.Position - block.Position):Dot(direction)
				distance = distance and math.min(distance, value) or value
			end
		end
		table.insert(vehicles, { sensorId = sensorId, distanceToFront = distance })
	end
	table.sort(vehicles, function(a, b) return a.sensorId < b.sensorId end)
	local signature = tostring(occupied)
	for _, vehicle in ipairs(vehicles) do
		-- Quantize the read model to avoid flooding HTTP for tiny physics jitter.
		signature ..= ":" .. vehicle.sensorId .. ":" .. (vehicle.distanceToFront and tostring(math.floor(vehicle.distanceToFront * 2)) or "unknown")
	end
	if section.occupationSignature == signature then return end
	section.occupationSignature, section.occupied = signature, occupied
	report({ occupied = occupied, traversalState = section.traversalState, vehicles = vehicles })
end

-- AŽD 71 crossing controller. It intentionally accepts both known model
-- families: modern models name lamps WhiteLight/RedLightA/RedLightB, while
-- AŽD 71 models use W/R/R1. A model with no ZÁV descendant simply operates
-- as a lights-only crossing.
local DEFAULT_WARNING_SECONDS = 8
local DEFAULT_LOWER_SECONDS = 7
local DEFAULT_RAISE_SECONDS = 7
local DEFAULT_WHITE_DELAY_SECONDS = 0
local BARRIER_UP_X = math.rad(-84)
local BARRIER_DOWN_X = 0
local FAR_FUTURE_TIMESTAMP = 9e15

local function positiveNumberOrDefault(value, defaultValue)
	return type(value) == "number" and value > 0 and value or defaultValue
end

local function nonNegativeNumberOrDefault(value, defaultValue)
	return type(value) == "number" and value >= 0 and value or defaultValue
end

local function getLevelCrossingTimings(linkedStates)
	for _, linkedState in ipairs(linkedStates) do
		local timings = linkedState.levelCrossingTimings
		if type(timings) == "table" then
			return {
				warningSeconds = positiveNumberOrDefault(timings.warningSeconds, DEFAULT_WARNING_SECONDS),
				lowerSeconds = positiveNumberOrDefault(timings.lowerSeconds, DEFAULT_LOWER_SECONDS),
				raiseSeconds = positiveNumberOrDefault(timings.raiseSeconds, DEFAULT_RAISE_SECONDS),
				whiteDelaySeconds = nonNegativeNumberOrDefault(timings.whiteDelaySeconds, DEFAULT_WHITE_DELAY_SECONDS),
				bellContinuesAfterLowering = timings.bellContinuesAfterLowering == true,
			}
		end
	end
	return {
		warningSeconds = DEFAULT_WARNING_SECONDS,
		lowerSeconds = DEFAULT_LOWER_SECONDS,
		raiseSeconds = DEFAULT_RAISE_SECONDS,
		whiteDelaySeconds = DEFAULT_WHITE_DELAY_SECONDS,
		bellContinuesAfterLowering = false,
	}
end

local function findNamedDescendants(instance, targetNames, className)
	local found = {}
	local names = {}
	for _, name in ipairs(targetNames) do
		names[name] = true
	end

	local function visit(candidate)
		if names[candidate.Name] and (not className or candidate:IsA(className)) then
			push(found, candidate)
		end
	end

	visit(instance)
	for _, descendant in ipairs(instance:GetDescendants()) do
		visit(descendant)
	end
	return found
end

local function isBellSound(component, sound)
	local ancestor = sound.Parent
	while ancestor and ancestor ~= component do
		if ancestor.Name == "Reproduktor" then
			return true
		end
		ancestor = ancestor.Parent
	end
	return false
end

local function getLevelCrossingHardware(component)
	local barriers = findNamedDescendants(component, { "ZÁV", "ZAV" }, "Model")
	local bells = {}
	for _, descendant in ipairs(component:GetDescendants()) do
		if descendant:IsA("Sound") and isBellSound(component, descendant) then
			push(bells, descendant)
		end
	end

	return {
		barriers = barriers,
		bells = bells,
	}
end

local function setBellsActive(bells, active)
	for _, bell in ipairs(bells) do
		if active then
			bell.Looped = true
			if not bell.IsPlaying then bell:Play() end
		else
			bell:Stop()
		end
	end
end

local function getBarrierTargetCFrame(barrier, xAngle)
	local pivot = barrier:GetPivot()
	local _, yAngle, zAngle = pivot:ToOrientation()
	return CFrame.new(pivot.Position) * CFrame.fromOrientation(xAngle, yAngle, zAngle)
end

local function setBarrierPosition(barrier, xAngle)
	barrier:PivotTo(getBarrierTargetCFrame(barrier, xAngle))
end

local function setBarrierAnimation(component, target, startAt, duration)
	component:SetAttribute(LEVEL_CROSSING_BARRIER_DURATION_ATTRIBUTE, duration)
	component:SetAttribute(LEVEL_CROSSING_BARRIER_START_AT_ATTRIBUTE, startAt)
	-- Set target last: clients use it as the commit signal after the timing
	-- attributes have replicated.
	component:SetAttribute(LEVEL_CROSSING_BARRIER_TARGET_ATTRIBUTE, target)
end

local function setLevelCrossingWhiteReturn(component, state)
	component:SetAttribute(
		LEVEL_CROSSING_WHITE_ENABLED_AT_ATTRIBUTE,
		state.whiteAllowed and workspace:GetServerTimeNow() + state.timings.whiteDelaySeconds or FAR_FUTURE_TIMESTAMP
	)
end

local function activateLevelCrossing(component, linkedStates, whiteAllowed)
	local state = levelCrossingStateByInstance[component]
	if not state then
		state = {
			active = false,
			whiteAllowed = whiteAllowed,
			timings = getLevelCrossingTimings(linkedStates),
			barriersRaised = true,
			generation = 0,
			hardware = getLevelCrossingHardware(component),
		}
		levelCrossingStateByInstance[component] = state
		for _, barrier in ipairs(state.hardware.barriers) do setBarrierPosition(barrier, BARRIER_UP_X) end
		setBarrierAnimation(component, "up", workspace:GetServerTimeNow(), 0)
	end
	if state.active then return end

	state.active = true
	state.whiteAllowed = whiteAllowed
	state.timings = getLevelCrossingTimings(linkedStates)
	state.barriersRaised = false
	state.generation += 1
	local generation = state.generation
	setBellsActive(state.hardware.bells, true)
	setBarrierAnimation(
		component,
		"down",
		workspace:GetServerTimeNow() + state.timings.warningSeconds,
		state.timings.lowerSeconds
	)

	task.spawn(function()
		task.wait(state.timings.warningSeconds)
		if not state.active or state.generation ~= generation then return end
		task.wait(state.timings.lowerSeconds)
		if not state.active or state.generation ~= generation then return end
		if #state.hardware.barriers > 0 and not state.timings.bellContinuesAfterLowering then
			setBellsActive(state.hardware.bells, false)
		end
	end)
end

local function deactivateLevelCrossing(component, linkedStates, whiteAllowed)
	local state = levelCrossingStateByInstance[component]
	if not state then
		state = {
			active = false, whiteAllowed = whiteAllowed, timings = getLevelCrossingTimings(linkedStates), barriersRaised = true, generation = 0,
			hardware = getLevelCrossingHardware(component),
		}
		levelCrossingStateByInstance[component] = state
		for _, barrier in ipairs(state.hardware.barriers) do setBarrierPosition(barrier, BARRIER_UP_X) end
		setBarrierAnimation(component, "up", workspace:GetServerTimeNow(), 0)
		component:SetAttribute(
			LEVEL_CROSSING_WHITE_ENABLED_AT_ATTRIBUTE,
			whiteAllowed and workspace:GetServerTimeNow() or FAR_FUTURE_TIMESTAMP
		)
		return
	end
	state.whiteAllowed = whiteAllowed
	state.timings = getLevelCrossingTimings(linkedStates)
	if not state.active then
		setLevelCrossingWhiteReturn(component, state)
		return
	end

	state.active = false
	state.barriersRaised = false
	state.generation += 1
	local generation = state.generation
	-- White permission is independent of the barrier motion. It remains off
	-- until the backend reports the next sensor clear, then uses only its own
	-- configured delay.
	setLevelCrossingWhiteReturn(component, state)
	setBarrierAnimation(component, "up", workspace:GetServerTimeNow(), state.timings.raiseSeconds)

	task.spawn(function()
		task.wait(state.timings.raiseSeconds)
		if state.active or state.generation ~= generation then return end
		state.barriersRaised = true
		setBellsActive(state.hardware.bells, false)
	end)
end

local function collectTaggedComponents(instance)
	local components = {
		signals = {},
		occupations = buildOccupationSections(instance),
		switches = {},
		levelCrossings = {},
	}

	local function visit(candidate)
		local componentType = normalizeComponentType(candidate:GetAttribute(COMPONENT_TYPE_ATTRIBUTE))
		if not componentType then
			return
		end

		if SIGNAL_COMPONENT_TYPES[componentType] then
			push(components.signals, candidate)
		end
		if SWITCH_COMPONENT_TYPES[componentType] then
			push(components.switches, candidate)
		end
		if LEVEL_CROSSING_COMPONENT_TYPES[componentType] then
			push(components.levelCrossings, candidate)
		end
	end

	visit(instance)
	for _, descendant in ipairs(instance:GetDescendants()) do
		visit(descendant)
	end

	return components
end

function HardwareDriver.DescribeInstance(instance)
	local components = collectTaggedComponents(instance)

	if #components.signals == 0 then
		local componentType = nil
		if instance and instance.GetAttribute then
			componentType = normalizeComponentType(instance:GetAttribute(COMPONENT_TYPE_ATTRIBUTE))
		end

		local hasSignalLamp = hasNamedBasePart(instance, "z") or hasNamedBasePart(instance, "c")
		if SIGNAL_COMPONENT_TYPES[componentType] or hasSignalLamp then
			push(components.signals, instance)
		end
	end

	if #components.switches == 0 then
		local componentType = nil
		if instance and instance.GetAttribute then
			componentType = normalizeComponentType(instance:GetAttribute(COMPONENT_TYPE_ATTRIBUTE))
		end

		local hasSwitchVariant = hasNamedBasePart(instance, "ONE")
			or hasNamedBasePart(instance, "TWO")
			or hasNamedBasePart(instance, "THREE")
		if
			SWITCH_COMPONENT_TYPES[componentType]
			or hasSwitchVariant
		then
			push(components.switches, instance)
		end
	end

	return {
		signals = components.signals,
		occupations = components.occupations,
		switches = components.switches,
		levelCrossings = components.levelCrossings,
		hasSignals = #components.signals > 0,
		hasOccupations = #components.occupations > 0,
		hasSwitches = #components.switches > 0,
		hasLevelCrossings = #components.levelCrossings > 0,
	}
end

-- linkedStates contains every JOP tile linked to this Instance. Each entry has:
-- stationId, pieceId, pieceType, groups, texts, and switchAlignment.
function HardwareDriver.ApplyInstanceState(instance, linkedStates, capabilities)
	capabilities = capabilities or HardwareDriver.DescribeInstance(instance)

	local firstSignal = nil
	local firstSwitch = nil
	local firstOccupation = nil
	local levelCrossingActive = false
	local levelCrossingWhiteAllowed = true
	for _, state in ipairs(linkedStates) do
		if not firstSignal and isSignalState(state) then
			firstSignal = state
		end
		if not firstSwitch and isSwitchState(state) then
			firstSwitch = state
		end
		if not firstOccupation and isOccupationState(state) then
			firstOccupation = state
		end
		if state.levelCrossingActive == true then
			levelCrossingActive = true
		end
		if state.levelCrossingWhiteAllowed == false then
			levelCrossingWhiteAllowed = false
		end
	end

	for _, levelCrossingComponent in ipairs(capabilities.levelCrossings or {}) do
		CollectionService:AddTag(levelCrossingComponent, LEVEL_CROSSING_COMPONENT_TAG)
		local wasActive = levelCrossingActiveByInstance[levelCrossingComponent]
		if wasActive ~= levelCrossingActive then
			local changedAt = workspace:GetServerTimeNow()
			levelCrossingActiveByInstance[levelCrossingComponent] = levelCrossingActive
			levelCrossingComponent:SetAttribute(LEVEL_CROSSING_ACTIVE_ATTRIBUTE, levelCrossingActive)
			levelCrossingComponent:SetAttribute(LEVEL_CROSSING_CHANGED_AT_ATTRIBUTE, changedAt)
			if levelCrossingActive then
				levelCrossingComponent:SetAttribute(LEVEL_CROSSING_RED_UNTIL_ATTRIBUTE, FAR_FUTURE_TIMESTAMP)
				levelCrossingComponent:SetAttribute(LEVEL_CROSSING_WHITE_ENABLED_AT_ATTRIBUTE, FAR_FUTURE_TIMESTAMP)
				activateLevelCrossing(levelCrossingComponent, linkedStates, levelCrossingWhiteAllowed)
			else
				local timings = getLevelCrossingTimings(linkedStates)
				levelCrossingComponent:SetAttribute(LEVEL_CROSSING_RED_UNTIL_ATTRIBUTE, wasActive == nil and changedAt or changedAt + timings.raiseSeconds)
				levelCrossingComponent:SetAttribute(LEVEL_CROSSING_WHITE_ENABLED_AT_ATTRIBUTE, FAR_FUTURE_TIMESTAMP)
				deactivateLevelCrossing(levelCrossingComponent, linkedStates, levelCrossingWhiteAllowed)
			end
		else
			local state = levelCrossingStateByInstance[levelCrossingComponent]
			if state then
				local whiteAllowedChanged = state.whiteAllowed ~= levelCrossingWhiteAllowed
				state.whiteAllowed = levelCrossingWhiteAllowed
				if whiteAllowedChanged and not state.active then
					setLevelCrossingWhiteReturn(levelCrossingComponent, state)
				end
			end
		end
	end

	for _, signalComponent in ipairs(capabilities.signals) do
		if firstSignal then
			CollectionService:AddTag(signalComponent, SIGNAL_COMPONENT_TAG)
			local previousAspect = signalComponent:GetAttribute(SIGNAL_STATE_ATTRIBUTE)
			local previousFamily = signalComponent:GetAttribute(SIGNAL_FAMILY_ATTRIBUTE)
			signalComponent:SetAttribute(SIGNAL_STATE_ATTRIBUTE, firstSignal.resolvedSignalAspect)
			signalComponent:SetAttribute(SIGNAL_FAMILY_ATTRIBUTE, firstSignal.resolvedSignalFamily)
			signalComponent:SetAttribute(SIGNAL_PIECE_ID_ATTRIBUTE, firstSignal.pieceId)
			signalComponent:SetAttribute(SIGNAL_TEXT_ATTRIBUTE, firstSignal.texts and (firstSignal.pieceType == "lineblockAhSig" and firstSignal.texts.blocksignaltext or firstSignal.texts.text) or nil)
			if
				firstSignal.resolvedSignalFamily
				and firstSignal.resolvedSignalAspect
				and (previousAspect ~= firstSignal.resolvedSignalAspect or previousFamily ~= firstSignal.resolvedSignalFamily)
			then
				signalComponent:SetAttribute(SIGNAL_CHANGED_AT_ATTRIBUTE, workspace:GetServerTimeNow())
				SignalController.Apply(
					signalComponent,
					firstSignal.resolvedSignalFamily,
					firstSignal.resolvedSignalAspect
				)
			end
		else
			CollectionService:RemoveTag(signalComponent, SIGNAL_COMPONENT_TAG)
			signalComponent:SetAttribute(SIGNAL_STATE_ATTRIBUTE, nil)
			signalComponent:SetAttribute(SIGNAL_FAMILY_ATTRIBUTE, nil)
			signalComponent:SetAttribute(SIGNAL_CHANGED_AT_ATTRIBUTE, nil)
			signalComponent:SetAttribute(SIGNAL_PIECE_ID_ATTRIBUTE, nil)
			signalComponent:SetAttribute(SIGNAL_TEXT_ATTRIBUTE, nil)
		end
	end

	for _, switchComponent in ipairs(capabilities.switches) do
		if firstSwitch then
			local alignment = firstSwitch.switchAlignment or {}
			print(
				string.format(
					"[JOP][Apply] - Setting Switch %s piece=%s station=%s state=%s motors=[%s]",
					switchComponent:GetFullName(),
					tostring(firstSwitch.pieceId),
					tostring(firstSwitch.stationId),
					tostring(alignment.traversableState),
					formatMotorPositions(alignment)
				)
			)
			switchComponent:SetAttribute(SWITCH_STATE_ATTRIBUTE, alignment.traversableState)
			switchComponent:SetAttribute(SWITCH_PIECE_ID_ATTRIBUTE, firstSwitch.pieceId)
			switchComponent:SetAttribute("JOPResolvedMainPosition", alignment.motorPositions and alignment.motorPositions.main or nil)
			switchComponent:SetAttribute("JOPResolvedUpperPosition", alignment.motorPositions and alignment.motorPositions.upper or nil)
			switchComponent:SetAttribute("JOPResolvedLowerPosition", alignment.motorPositions and alignment.motorPositions.lower or nil)
		else
			switchComponent:SetAttribute(SWITCH_STATE_ATTRIBUTE, nil)
			switchComponent:SetAttribute(SWITCH_PIECE_ID_ATTRIBUTE, nil)
			switchComponent:SetAttribute("JOPResolvedMainPosition", nil)
			switchComponent:SetAttribute("JOPResolvedUpperPosition", nil)
			switchComponent:SetAttribute("JOPResolvedLowerPosition", nil)
		end
	end

	if firstSwitch and firstSwitch.switchAlignment and firstSwitch.switchAlignment.traversableState then
		applySwitchVisualState(instance, firstSwitch.switchAlignment.traversableState)
	end

	for _, occupationComponent in ipairs(capabilities.occupations) do
		local occupationPart = occupationComponent.parts and occupationComponent.parts[1] or occupationComponent
		if firstOccupation then
			occupationPart:SetAttribute("JOPResolvedOccupationState", firstOccupation.groups.occupation.state)
			occupationPart:SetAttribute("JOPResolvedOccupationPieceId", firstOccupation.pieceId)
		else
			occupationPart:SetAttribute("JOPResolvedOccupationState", nil)
			occupationPart:SetAttribute("JOPResolvedOccupationPieceId", nil)
		end
	end

	-- Switch and occupation components still expose their resolved state through
	-- attributes; their physical model contracts remain independent of crossing
	-- control.
	return true
end

local function observeAttribute(instance, attributeName, callback)
	local connection = instance:GetAttributeChangedSignal(attributeName):Connect(function()
		callback(instance:GetAttribute(attributeName))
	end)
	return function()
		connection:Disconnect()
	end
end

-- Known occupation volumes are hidden without changing collision/query/touch.
function HardwareDriver.HideOccupationSensors(instance, capabilities)
	capabilities = capabilities or HardwareDriver.DescribeInstance(instance)
	for _, section in ipairs(capabilities.occupations or {}) do
		for _, block in ipairs(section.parts) do
			hiddenOccupationParts[block] = true
			block.Transparency = 1
			block.CastShadow = false
		end
	end
end

-- report({ occupied = boolean, traversalState = string? }) when a sensor changes.
-- Return a disconnect function so the registry can safely rebuild observers.
function HardwareDriver.ObserveOccupation(instance, report, capabilities)
	capabilities = capabilities or HardwareDriver.DescribeInstance(instance)
	local sections = capabilities.occupations or {}
	if #sections == 0 then return function() end end
	ensureCountersCollisionGroup()
	HardwareDriver.HideOccupationSensors(instance, capabilities)
	local running = true
	local disconnectors, reconcilers = {}, {}

	for _, section in ipairs(sections) do
		section.touchCounts = {}
		section.occupationSignature = nil
		section.occupied = false
		section.clearGeneration = 0
		local clearPending = false
		local function publish(occupied, touchingParts)
			section.touchCounts = {}
			for part in pairs(touchingParts) do section.touchCounts[part] = 1 end
			reportSectionOccupiedChange(section, report, occupied)
		end
		local function reconcile()
			if not running then return end
			local occupied, touchingParts = sampleSectionOccupied(section)
			if occupied then
				section.clearGeneration += 1
				clearPending = false
				publish(true, touchingParts)
			elseif section.occupied then
				if clearPending then return end
				clearPending = true
				section.clearGeneration += 1
				local generation = section.clearGeneration
				-- TouchEnded and periodic scans use the same confirmed-clear rule.
				task.delay(OCCUPANCY_CLEAR_SETTLE_SECONDS, function()
					if not running or section.clearGeneration ~= generation then return end
					clearPending = false
					local stillOccupied, remaining = sampleSectionOccupied(section)
					publish(stillOccupied, remaining)
				end)
			else
				publish(false, touchingParts)
			end
		end
		local initiallyOccupied, touchingParts = sampleSectionOccupied(section)
		publish(initiallyOccupied, touchingParts)
		local queued = false
		local function queueCheck()
			if queued or not running then return end
			queued = true
			task.delay(0.08, function()
				queued = false
				reconcile()
			end)
		end
		push(reconcilers, reconcile)
		for _, block in ipairs(section.parts) do
			push(disconnectors, block.Touched:Connect(function(part)
				if not running or not isSensorPart(part) then return end
				-- Positive contact is immediate. Rebuild geometry instead of
				-- decrementing touch counts that a periodic scan replaced.
				section.clearGeneration += 1
				clearPending = false
				section.touchCounts[part] = 1
				reportSectionOccupiedChange(section, report, true)
			end))
			push(disconnectors, block.TouchEnded:Connect(function(part)
				if running and isSensorPart(part) then queueCheck() end
			end))
		end
	end
	task.spawn(function()
		task.wait(math.random() * OCCUPANCY_RECONCILE_SECONDS)
		while running do
			if not running then break end
			-- Also recover missed contacts on a previously free section.
			for _, reconcile in ipairs(reconcilers) do reconcile() end
			task.wait(OCCUPANCY_RECONCILE_SECONDS)
		end
	end)
	return function()
		running = false
		for _, connection in ipairs(disconnectors) do connection:Disconnect() end
	end
end

-- report({ controlSlot = "main"|"upper"|"lower", position = "left"|"right" })
-- when the physical switch reports its actual motor position.
function HardwareDriver.ObserveSwitchFeedback(instance, report, capabilities)
	capabilities = capabilities or HardwareDriver.DescribeInstance(instance)
	local disconnectors = {}

	for _, switchComponent in ipairs(capabilities.switches) do
		push(
			disconnectors,
			observeAttribute(switchComponent, POSITION_ATTRIBUTE, function(value)
				local controlSlot = switchComponent:GetAttribute(CONTROL_SLOT_ATTRIBUTE)
				if
					(value ~= "left" and value ~= "right")
					or (controlSlot ~= "main" and controlSlot ~= "upper" and controlSlot ~= "lower")
				then
					return
				end
				report({
					controlSlot = controlSlot,
					position = value,
				})
			end)
		)
	end

	return function()
		for _, disconnect in ipairs(disconnectors) do
			disconnect()
		end
	end
end

return HardwareDriver
