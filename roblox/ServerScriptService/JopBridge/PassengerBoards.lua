local HttpService = game:GetService("HttpService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local PassengerBoards = {}

function PassengerBoards.Start(api, sessionId, ready)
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
