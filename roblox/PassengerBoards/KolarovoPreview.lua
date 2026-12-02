-- Only PackageInstaller's exact testing-place branch calls this local fixture.
local HttpService = game:GetService("HttpService")
local Preview = {}
function Preview.Start(PassengerBoards, packageModel)
	local reference = workspace:GetServerTimeNow()
	local clockOffset = 0
	local function row(id, number, category, time, minute, destination, track, delay, atStation, cancelled)
		return { id = id, number = number, category = category, time = time, expectedMinute = minute,
			destination = destination, via = {"Komárno", "Nové Zámky"}, track = track,
			delay = delay, atStation = atStation, cancelled = cancelled }
	end
	local station = { stationId = "kolarovo", name = "Kolárovo", departures = {
		row("os-1", "2301", "Os", "12:01", 721, "Komárno", "1", 0, true, false),
		row("ic-2", "502", "IC", "12:10", 740, "Nové Zámky", "2", 10, false, false),
		row("os-3", "2305", "Os", "12:25", 745, "Komárno", "3", 0, false, false),
		row("cancel", "2307", "Os", "12:40", 760, "Komárno", "1", 0, false, true),
	}, arrivals = {
		row("arrival-1", "2300", "Os", "12:04", 724, "Komárno", "1", 0, false, false),
		row("arrival-2", "501", "IC", "12:15", 740, "Nové Zámky", "2", 5, false, false),
		row("arrival-3", "2304", "Os", "12:30", 750, "Komárno", "3", 0, false, false),
	} }
	for _, train in ipairs(station.arrivals) do train.via = {} end
	local initial = HttpService:JSONEncode(station)
	local revision = "initial"
	local api = {}
	function api:ReportPassengerBoards(_, stations)
		-- Keep inventory verification local in the disconnected testing place.
		packageModel:SetAttribute("PreviewBoardInventory", HttpService:JSONEncode(stations))
		return {ok = true}
	end
	function api:PassengerBoards(_, previous)
		return { revision = revision, stations = previous ~= revision and {station} or nil,
			clock = { secondOfDay = (43200 + workspace:GetServerTimeNow() - reference + clockOffset) % 86400,
				serverUnixMs = workspace:GetServerTimeNow() * 1000 } }
	end
	local refresh = PassengerBoards.Start(api, "kolarovo-preview", function() return true end)
	local command = Instance.new("BindableFunction")
	command.Name = "PreviewAction"
	command.OnInvoke = function(action)
		if action == "clock-forward" then clockOffset += 3600
		elseif action == "clock-midnight" then clockOffset = 86398 - (43200 + workspace:GetServerTimeNow() - reference)
		elseif action == "clock-reset" then clockOffset = 0
		elseif action == "reset" then station = HttpService:JSONDecode(initial) clockOffset = 0
		elseif action == "track-change" then station.departures[1].track = "2"
		elseif action == "cancel" then station.departures[1].cancelled = true
		elseif action == "destination" then station.departures[1].destination = "Bratislava hl.st."
		elseif action == "slovak-glyphs" then
			station.departures[1].destination = "Á Ä Č Ď É Í Ĺ Ľ Ň Ó Ô Ŕ Š Ť Ú Ý Ž"
			station.departures[1].via = {"á ä č ď é í ĺ ľ ň ó ô ŕ š ť ú ý ž", "0123456789 :.,-/? !"}
		elseif action == "higher-category" then station.departures[1].category = "EC"
		elseif action == "lower-category" then station.departures[1].category = "Os"
		elseif action == "clear" then station.departures = {} station.arrivals = {}
		else error("PreviewAction expects clock-forward, clock-midnight, clock-reset, reset, track-change, cancel, clear, destination, slovak-glyphs, higher-category, or lower-category") end
		revision = action
		refresh()
		return action
	end
	command.Parent = packageModel
end
return Preview
