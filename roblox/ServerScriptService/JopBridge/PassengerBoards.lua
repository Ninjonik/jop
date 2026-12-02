local HttpService = game:GetService("HttpService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local PassengerBoards = {}

function PassengerBoards.Start(api, sessionId, ready)
	local CollectionService = game:GetService("CollectionService")
	local inventoryQueued, inventorySending = false, false
	local observed = {}
	local report
	local function scheduleReport()
		if inventoryQueued then return end
		inventoryQueued = true
		task.delay(.3, function() inventoryQueued = false report() end)
	end
	report = function()
		if inventorySending then scheduleReport() return end
		if not ready() then task.delay(2, scheduleReport) return end
		local stations = {}
		for _, tag in ipairs({"JopStationBoard", "JopPlatformBoard"}) do
			for _, board in ipairs(CollectionService:GetTagged(tag)) do
				if board:IsDescendantOf(workspace) then
					if not observed[board] then
						local connections = {}
						for _, name in ipairs({"JOPStationId", "JOPBoardMode", "JOPTrack", "MaxTrains"}) do
							table.insert(connections, board:GetAttributeChangedSignal(name):Connect(scheduleReport))
						end
						observed[board] = connections
					end
					local stationId = board:GetAttribute("JOPStationId")
					local mode = tag == "JopPlatformBoard" and "platform" or (board:GetAttribute("JOPBoardMode") or "departures")
					local track = tostring(board:GetAttribute("JOPTrack") or board.Name)
					if type(stationId) == "string" and stationId ~= "" and (mode == "platform" or mode == "arrivals" or mode == "departures") then
						stations[stationId] = stations[stationId] or {}
						local key = mode == "platform" and "platform:" .. track or mode
						local capacity = mode == "platform" and 1 or math.clamp(math.floor(tonumber(board:GetAttribute("MaxTrains")) or 5), 1, 100)
						local previous = stations[stationId][key]
						stations[stationId][key] = {key = key, mode = mode, track = mode == "platform" and track or "", capacity = math.max(capacity, previous and previous.capacity or 0)}
					end
				end
			end
		end
		local payload = {}
		for stationId, groups in pairs(stations) do
			local list = {}
			for _, group in pairs(groups) do table.insert(list, group) end
			table.sort(list, function(a,b) return a.key < b.key end)
			table.insert(payload, {stationId = stationId, groups = list})
		end
		table.sort(payload, function(a,b) return a.stationId < b.stationId end)
		inventorySending = true
		local ok, failure = pcall(function() api:ReportPassengerBoards(sessionId, payload) end)
		inventorySending = false
		if not ok then warn("[JOP] Board inventory report failed: " .. tostring(failure)) task.delay(5, scheduleReport) end
	end
	for _, tag in ipairs({"JopStationBoard", "JopPlatformBoard"}) do
		CollectionService:GetInstanceAddedSignal(tag):Connect(scheduleReport)
		CollectionService:GetInstanceRemovedSignal(tag):Connect(function(board)
			if observed[board] then for _, connection in ipairs(observed[board]) do connection:Disconnect() end observed[board] = nil end
			scheduleReport()
		end)
	end
	local function boardMoved(instance)
		if CollectionService:HasTag(instance, "JopStationBoard") or CollectionService:HasTag(instance, "JopPlatformBoard") then scheduleReport() end
	end
	workspace.DescendantAdded:Connect(boardMoved)
	workspace.DescendantRemoving:Connect(boardMoved)
	scheduleReport()
	local folder = ReplicatedStorage:FindFirstChild("JopPassengerBoards")
	if not folder then
		folder = Instance.new("Folder")
		folder.Name = "JopPassengerBoards"
		folder.Parent = ReplicatedStorage
	end
	local revision = ""
	local fetching, requested = false, false
	local retryThread = nil
	local failures = 0
	local refresh
	refresh = function(expectedRevision)
		if not ready() then return end
		if type(expectedRevision) == "string" and expectedRevision == revision and revision ~= "" then return end
		if fetching then requested = true return end
		fetching = true
		repeat
			requested = false
			local ok, failure = pcall(function()
				local response = api:PassengerBoards(sessionId, revision)
				assert(type(response.revision) == "string" and type(response.clock) == "table", "Invalid passenger board response")
				local clock = response.clock
				-- A shared sample advances on clients, including when the DIS clock is not configured.
				folder:SetAttribute("ClockSample", HttpService:JSONEncode({
					secondOfDay = clock.secondOfDay, serverUnixMs = clock.serverUnixMs,
				}))
				folder:SetAttribute("SecondOfDay", clock.secondOfDay)
				folder:SetAttribute("SampleTime", clock.serverUnixMs / 1000)
				if response.stations then
					local present = {}
					for _, station in ipairs(response.stations) do
						present[station.stationId] = true
						local value = folder:FindFirstChild(station.stationId)
						if not value then value = Instance.new("StringValue") value.Name = station.stationId value.Parent = folder end
						local encoded = HttpService:JSONEncode(station)
						if value.Value ~= encoded then value.Value = encoded end
					end
					for _, value in ipairs(folder:GetChildren()) do
						if value:IsA("StringValue") and not present[value.Name] then value:Destroy() end
					end
				end
				revision = response.revision
			end)
			if ok then
				failures = 0
				if retryThread then task.cancel(retryThread) retryThread = nil end
			else
				warn("[JOP] Passenger boards refresh failed: " .. tostring(failure))
				failures += 1
				if not retryThread then
					retryThread = task.delay(math.min(30, 2 ^ math.min(failures, 5)), function()
						retryThread = nil
						refresh()
					end)
				end
			end
		until not requested
		fetching = false
	end
	task.defer(refresh)
	return refresh
end
return PassengerBoards
