local HttpService = game:GetService("HttpService")

local InstanceRegistry = {}
InstanceRegistry.__index = InstanceRegistry

local function normalizeStationId(value)
	if type(value) ~= "string" then
		return nil
	end

	local trimmed = string.match(value, "^%s*(.-)%s*$")
	if not trimmed or trimmed == "" then
		return nil
	end

	return string.lower(trimmed)
end

local function decodeLinks(instance, linkValueName)
	local linkValue = instance:FindFirstChild(linkValueName)
	if not linkValue or not linkValue:IsA("StringValue") then
		return nil
	end

	local encoded = linkValue.Value
	if type(encoded) ~= "string" or encoded == "" then
		return nil
	end

	local success, links = pcall(function()
		return HttpService:JSONDecode(encoded)
	end)
	if not success or type(links) ~= "table" then
		warn(string.format("[JOP] Invalid %s StringValue JSON on %s", linkValueName, instance:GetFullName()))
		return nil
	end

	local valid = {}
	for _, link in ipairs(links) do
		if type(link) == "table" and type(link.stationId) == "string" and type(link.pieceId) == "string" then
			local stationId = normalizeStationId(link.stationId)
			if not stationId then
				continue
			end

			local entry = { stationId = stationId, pieceId = link.pieceId }
            if link.ahSection == "whole" or link.ahSection == "near" or link.ahSection == "far" then
                entry.ahSection = link.ahSection
            end
            if link.signalRole == "distant" then entry.signalRole = "distant" end
			if type(link.traversalState) == "string" and link.traversalState ~= "" then
				entry.traversalState = link.traversalState
			end
			table.insert(valid, entry)
		end
	end
	return #valid > 0 and valid or nil
end

function InstanceRegistry.new(config, hardwareDriver, onOccupation, onSwitchFeedback)
	local self = setmetatable({}, InstanceRegistry)
	self._linkValueName = config.LinkValueName
	self._driver = hardwareDriver
	self._onOccupation = onOccupation
	self._onSwitchFeedback = onSwitchFeedback
	self._entries = {}
	self._connections = {}
	self._linkValueConnections = {}
	self._statesByKey = {}
	self._instancesByPieceKey = {}
	self._warnedMissingSignalComponents = {}
	self._warnedUnknownSnapshotLinks = {}
	return self
end

local function formatLink(link)
	if type(link.traversalState) == "string" and link.traversalState ~= "" then
		return string.format(
			"{stationId=%s, pieceId=%s, traversalState=%s}",
			link.stationId,
			link.pieceId,
			link.traversalState
		)
	end

	return string.format("{stationId=%s, pieceId=%s}", link.stationId, link.pieceId)
end

local function mergeOccupationReport(link, report)
	if type(report) ~= "table" then
		return report
	end

	local merged = {}
	for key, value in pairs(report) do
		merged[key] = value
	end

    if link.ahSection then merged.ahSection = link.ahSection end
	if merged.traversalState == nil and type(link.traversalState) == "string" then
		merged.traversalState = link.traversalState
	end

	return merged
end

local function normalizeOccupationTraversalForPiece(link, report, state)
	if type(report) ~= "table" or type(state) ~= "table" then
		return report
	end

	-- A single switch uses `t` for its diagonal visual occupation, whereas the
	-- single extended switch's diagonal route is `blTtr`. Both models expose
	-- Straight/Diagonal sensors, so resolve the ambiguous sensor name using the
	-- linked JOP tile type from the latest snapshot.
	if (state.pieceType == "singleExtendedSwitch" or state.pieceType == "singleMegaSwitch") and report.traversalState == "t" then
		local normalized = {}
		for key, value in pairs(report) do
			normalized[key] = value
		end
		normalized.traversalState = "blTtr"
		return normalized
	end

	return report
end

local function formatUpdateSummary(state)
	if type(state) ~= "table" then
		return "unknown"
	end

	if state.resolvedSignalAspect ~= nil or state.resolvedSignalFamily ~= nil then
		return string.format(
			"signal family=%s aspect=%s",
			tostring(state.resolvedSignalFamily),
			tostring(state.resolvedSignalAspect)
		)
	end

	if type(state.switchAlignment) == "table" then
		local fragments = {}
		local motorPositions = state.switchAlignment.motorPositions
		if type(motorPositions) == "table" then
			for _, slot in ipairs({ "main", "upper", "lower" }) do
				if motorPositions[slot] ~= nil then
					table.insert(fragments, string.format("%s=%s", slot, tostring(motorPositions[slot])))
				end
			end
		end
		return string.format(
			"switch state=%s motors=[%s]",
			tostring(state.switchAlignment.traversableState),
			#fragments > 0 and table.concat(fragments, ", ") or "none"
		)
	end

	if type(state.groups) == "table" and type(state.groups.occupation) == "table" then
		return string.format(
			"occupation state=%s variant=%s",
			tostring(state.groups.occupation.state),
			tostring(state.groups.occupation.variant)
		)
	end

	return tostring(state.pieceType or "piece")
end

function InstanceRegistry:_applyEntry(instance, entry)
	local linkedStates = {}
	for _, link in ipairs(entry.links) do
		local state = self._statesByKey[link.stationId .. "\0" .. link.pieceId]
		if state then
            if link.signalRole == "distant" then
                local distant = table.clone(state)
                distant.resolvedSignalFamily = "premain"
                distant.resolvedSignalAspect = (state.resolvedSignalAspect == "proceed" or state.resolvedSignalAspect == "caution") and "proceed" or "caution"
                table.insert(linkedStates, distant)
            else table.insert(linkedStates, state) end
		end
	end
	if #linkedStates > 0 then
		self._driver.ApplyInstanceState(instance, linkedStates, entry.capabilities)
	end
end

function InstanceRegistry:_linkEntryToPieceKeys(instance, entry)
	for _, link in ipairs(entry.links) do
		local pieceKey = link.stationId .. "\0" .. link.pieceId
		local instances = self._instancesByPieceKey[pieceKey]
		if not instances then
			instances = {}
			self._instancesByPieceKey[pieceKey] = instances
		end
		instances[instance] = true
	end
end

function InstanceRegistry:_unlinkEntryFromPieceKeys(instance, entry)
	for _, link in ipairs(entry.links) do
		local pieceKey = link.stationId .. "\0" .. link.pieceId
		local instances = self._instancesByPieceKey[pieceKey]
		if instances then
			instances[instance] = nil
			if next(instances) == nil then
				self._instancesByPieceKey[pieceKey] = nil
			end
		end
	end
end

function InstanceRegistry:_remove(instance)
	local entry = self._entries[instance]
	if not entry then
		return
	end
    -- Removing/rebinding an AH detector is loss of evidence, never proof of clearance.
    for _,link in ipairs(entry.links) do
        if link.ahSection then self._onOccupation(link, { ahSection=link.ahSection,
            sourceId=entry.sourceId, occupied=true, unknown=true }) end
    end
	entry.disconnectOccupation()
	entry.disconnectSwitchFeedback()
	self:_unlinkEntryFromPieceKeys(instance, entry)
	self._entries[instance] = nil
end

function InstanceRegistry:_bindLinkValue(instance)
	local watcher = self._linkValueConnections[instance]
	if not watcher then
		return
	end

	local linkValue = instance:FindFirstChild(self._linkValueName)
	if linkValue and not linkValue:IsA("StringValue") then
		linkValue = nil
	end
	if watcher.value == linkValue then
		return
	end

	if watcher.valueConnection then
		watcher.valueConnection:Disconnect()
		watcher.valueConnection = nil
	end

	watcher.value = linkValue
	if linkValue then
		watcher.valueConnection = linkValue.Changed:Connect(function()
			self:_refresh(instance)
		end)
	end
end

function InstanceRegistry:_unwatch(instance)
	local watcher = self._linkValueConnections[instance]
	if not watcher then
		return
	end

	watcher.childAddedConnection:Disconnect()
	watcher.childRemovedConnection:Disconnect()
	if watcher.valueConnection then
		watcher.valueConnection:Disconnect()
	end
	self._linkValueConnections[instance] = nil
end

function InstanceRegistry:_refresh(instance)
	self:_remove(instance)
	local links = decodeLinks(instance, self._linkValueName)
	if not links then
		return
	end
	local capabilities = self._driver.DescribeInstance and self._driver.DescribeInstance(instance) or nil
	if capabilities
		and not capabilities.hasSignals
		and not capabilities.hasOccupations
		and not capabilities.hasSwitches
		and not capabilities.hasLevelCrossings
	then
		local linkStrings = {}
		for _, link in ipairs(links) do
			table.insert(linkStrings, formatLink(link))
		end
		warn(
			string.format(
				"[JOP] Linked instance has JOPPieceLinks but no recognized bridge capabilities: %s -> %s",
				instance:GetFullName(),
				table.concat(linkStrings, ", ")
			)
		)
	end

    local sourceId = instance:GetAttribute("JOPAhDetectorId")
    local hasAh = false
    for _,link in ipairs(links) do if link.ahSection then hasAh = true end end
    if hasAh then
        for other, entry in pairs(self._entries) do
            if other ~= instance and entry.sourceId == sourceId then sourceId = nil; break end
        end
    end
    if hasAh and (type(sourceId) ~= "string" or sourceId == "") then
        sourceId = HttpService:GenerateGUID(false)
        instance:SetAttribute("JOPAhDetectorId", sourceId)
    end
    local ahOccupationSignatures = {}
    local detectorInvalid = false
    local function reportOccupation(report)
		for _, link in ipairs(links) do
			local state = self._statesByKey[link.stationId .. "\0" .. link.pieceId]
			local normalizedReport = normalizeOccupationTraversalForPiece(link, report, state)
            local merged = mergeOccupationReport(link, normalizedReport)
            if link.ahSection then
                merged.sourceId = sourceId
                if detectorInvalid or #capabilities.occupations ~= 1 then merged.unknown = true; merged.occupied = true end
                -- AH needs section transitions, not every wagon's changing front distance.
                -- Ordinary RPB/track links retain their complete identity telemetry.
                local key = link.stationId .. "\0" .. link.pieceId .. "\0" .. link.ahSection
                local signature = tostring(merged.occupied) .. ":" .. tostring(merged.unknown)
                if ahOccupationSignatures[key] == signature then continue end
                ahOccupationSignatures[key] = signature
                merged.vehicles = nil
            end
			self._onOccupation(link, merged)
		end
	end
    local geometryConnection
    if hasAh then
        local sensedParts = {}
        for _, section in ipairs(capabilities.occupations) do
            for _, part in ipairs(section.parts) do sensedParts[part] = true end
        end
        geometryConnection = instance.DescendantRemoving:Connect(function(removed)
            if not sensedParts[removed] then return end
            -- A removed volume is missing evidence, even if the remaining volumes are empty.
            -- Latch unknown until the detector is deliberately rebound/recommissioned.
            detectorInvalid = true
            reportOccupation({ occupied = true, unknown = true })
        end)
    end
    local stopOccupation = self._driver.ObserveOccupation(instance, reportOccupation, capabilities)
    local function disconnectOccupation()
        if geometryConnection then geometryConnection:Disconnect() end
        stopOccupation()
    end
	local disconnectSwitchFeedback = self._driver.ObserveSwitchFeedback(instance, function(report)
		for _, link in ipairs(links) do
			self._onSwitchFeedback(link, report)
		end
	end, capabilities)

	self._entries[instance] = {
		links = links,
        sourceId = sourceId,
		capabilities = capabilities,
		disconnectOccupation = disconnectOccupation,
		disconnectSwitchFeedback = disconnectSwitchFeedback,
	}
	self:_linkEntryToPieceKeys(instance, self._entries[instance])
	self:_applyEntry(instance, self._entries[instance])
end

function InstanceRegistry:_watch(instance)
	if self._linkValueConnections[instance] then
		return
	end
	self._linkValueConnections[instance] = {
		value = nil,
		valueConnection = nil,
		childAddedConnection = instance.ChildAdded:Connect(function(child)
			if child.Name == self._linkValueName and child:IsA("StringValue") then
				self:_bindLinkValue(instance)
				self:_refresh(instance)
			end
		end),
		childRemovedConnection = instance.ChildRemoved:Connect(function(child)
			if child.Name == self._linkValueName and child:IsA("StringValue") then
				self:_bindLinkValue(instance)
				self:_refresh(instance)
			end
		end),
	}
	self:_bindLinkValue(instance)
	self:_refresh(instance)
end

function InstanceRegistry:Start()
	-- Observe only link owners. Their existing child listeners handle replacement
	-- and removal, including moves between parents inside the DataModel.
	local function discover(value)
		if value.Name == self._linkValueName and value:IsA("StringValue") and value.Parent then
			self:_watch(value.Parent)
		end
	end
	table.insert(self._connections, game.DescendantAdded:Connect(discover))
	for _, value in ipairs(game:GetDescendants()) do discover(value) end
	table.insert(self._connections, game.DescendantRemoving:Connect(function(instance)
		if self._linkValueConnections[instance] then
			self:_remove(instance)
			self:_unwatch(instance)
		end
	end))
end

function InstanceRegistry:DebugPrintLinks()
	print("[JOP] Linked Roblox instances discovered:")

	local printedAny = false
	for instance, entry in pairs(self._entries) do
		printedAny = true
		local linkStrings = {}
		for _, link in ipairs(entry.links) do
			table.insert(linkStrings, formatLink(link))
		end
		print(string.format("[JOP] %s -> %s", instance:GetFullName(), table.concat(linkStrings, ", ")))
	end

	if not printedAny then
		print("[JOP] No linked Roblox instances were found.")
	end
end

local function isSignalState(state)
	return type(state) == "table" and type(state.groups) == "table" and type(state.groups.signal) == "table"
end

function InstanceRegistry:_warnMissingSignalComponents()
	local representedPieceKeys = {}
	for _, entry in pairs(self._entries) do
		if entry.capabilities and entry.capabilities.hasSignals then
			for _, link in ipairs(entry.links) do
				representedPieceKeys[link.stationId .. "\0" .. link.pieceId] = true
			end
		end
	end

	for pieceKey, state in pairs(self._statesByKey) do
		if isSignalState(state) and not representedPieceKeys[pieceKey] then
			if not self._warnedMissingSignalComponents[pieceKey] then
				warn(
					string.format(
						"[JOP][Apply] No linked signal component discovered for piece=%s station=%s",
						tostring(state.pieceId),
						tostring(state.stationId)
					)
				)
				self._warnedMissingSignalComponents[pieceKey] = true
			end
		else
			self._warnedMissingSignalComponents[pieceKey] = nil
		end
	end
end

function InstanceRegistry:_warnUnknownSnapshotLinks()
	for instance, entry in pairs(self._entries) do
		for _, link in ipairs(entry.links) do
			local pieceKey = link.stationId .. "\0" .. link.pieceId
			if self._statesByKey[pieceKey] then
				self._warnedUnknownSnapshotLinks[pieceKey] = nil
			elseif not self._warnedUnknownSnapshotLinks[pieceKey] then
				warn(
					string.format(
						"[JOP][Link] Backend snapshot has no matching station/piece for %s -> %s",
						instance:GetFullName(),
						formatLink(link)
					)
				)
				self._warnedUnknownSnapshotLinks[pieceKey] = true
			end
		end
	end
end

function InstanceRegistry:ApplySnapshot(snapshot)
	print(
		string.format(
			"[JOP][Registry] Applying snapshot for session %s with %d stations",
			tostring(snapshot.sessionId),
			type(snapshot.stations) == "table" and #snapshot.stations or 0
		)
	)
	self._statesByKey = {}
	for _, station in ipairs(snapshot.stations) do
		local stationId = normalizeStationId(station.stationId)
		for pieceId, piece in pairs(station.pieces) do
			if stationId then
				self._statesByKey[stationId .. "\0" .. pieceId] = {
					stationId = stationId,
				pieceId = pieceId,
				pieceType = piece.type,
				groups = piece.groups,
				texts = piece.texts,
				switchAlignment = piece.switchAlignment,
				resolvedSignalFamily = piece.resolvedSignalFamily,
				resolvedSignalAspect = piece.resolvedSignalAspect,
				levelCrossingActive = piece.levelCrossingActive,
				levelCrossingWhiteAllowed = piece.levelCrossingWhiteAllowed,
				levelCrossingTimings = piece.levelCrossingTimings,
			}
				print(
					string.format(
						"[JOP][Registry] - Snapshot %s/%s -> %s",
						stationId,
						tostring(pieceId),
						formatUpdateSummary(self._statesByKey[stationId .. "\0" .. pieceId])
					)
				)
			end
		end
	end

	for instance, entry in pairs(self._entries) do
		self:_applyEntry(instance, entry)
	end
	self:_warnUnknownSnapshotLinks()
	self:_warnMissingSignalComponents()
end

function InstanceRegistry:ApplyUpdates(updateBatch)
	if type(updateBatch) ~= "table" or type(updateBatch.updates) ~= "table" then
		return
	end

	print(
		string.format(
			"[JOP][Registry] Applying queued updates cursor=%s count=%d",
			tostring(updateBatch.cursor),
			#updateBatch.updates
		)
	)

	local touchedInstances = {}

	for _, update in ipairs(updateBatch.updates) do
		local stationId = normalizeStationId(update.stationId)
		if not stationId then
			continue
		end

		local pieceKey = stationId .. "\0" .. update.pieceId
		self._statesByKey[pieceKey] = {
			stationId = stationId,
			pieceId = update.pieceId,
			pieceType = update.piece.type,
			groups = update.piece.groups,
			texts = update.piece.texts,
			switchAlignment = update.piece.switchAlignment,
			resolvedSignalFamily = update.piece.resolvedSignalFamily,
			resolvedSignalAspect = update.piece.resolvedSignalAspect,
			levelCrossingActive = update.piece.levelCrossingActive,
			levelCrossingWhiteAllowed = update.piece.levelCrossingWhiteAllowed,
			levelCrossingTimings = update.piece.levelCrossingTimings,
		}
		print(
			string.format(
				"[JOP][Registry] - Update %s/%s -> %s",
				stationId,
				tostring(update.pieceId),
				formatUpdateSummary(self._statesByKey[pieceKey])
			)
		)

		local instances = self._instancesByPieceKey[pieceKey]
		if instances then
			for instance, _ in pairs(instances) do
				touchedInstances[instance] = true
			end
		end
	end

	for instance, _ in pairs(touchedInstances) do
		local entry = self._entries[instance]
		if entry then
			self:_applyEntry(instance, entry)
		end
	end
	self:_warnMissingSignalComponents()
end

return InstanceRegistry
