-- Isolated Studio fixture only. Never install this script in the live bridge.
local HttpService = game:GetService("HttpService")
local root = workspace:WaitForChild("JopPassengerBoardTest")
local state = {
 stationId = "Výdlovec", name = "Výdlovec", arrivals = {}, departures = {
  { id = "os", number = "1001", category = "Os", time = "12:01", expectedMinute = 721, destination = "Ostratice", via = {"Hrachovište", "Ostratice"}, track = "1", delay = 0, atStation = true, cancelled = false },
  { id = "r", number = "602", category = "R", time = "12:10", expectedMinute = 740, destination = "Bratislava hl.st.", via = {"Hrachovište", "Ostratice"}, track = "2", delay = 10, atStation = false, cancelled = false },
  { id = "cancelled", number = "1003", category = "Os", time = "12:30", expectedMinute = 750, destination = "Ostratice", via = {}, track = "", delay = 0, atStation = false, cancelled = true },
 }
}
state.arrivals = { table.clone(state.departures[2]) }
state.arrivals[1].destination = "Hrachovište"
local initialTime = workspace:GetServerTimeNow()
local response = { revision = "fixture-1", stations = { state } }
local fakeApi = {}
function fakeApi:PassengerBoards(_, revision)
 return { revision = response.revision, stations = revision ~= response.revision and response.stations or nil,
  clock = { secondOfDay = 43200 + workspace:GetServerTimeNow() - initialTime, serverUnixMs = workspace:GetServerTimeNow() * 1000 } }
end
local refresh = require(root.PassengerBoards).Start(fakeApi, "fixture", function() return true end)
local stage = Instance.new("BindableFunction") stage.Name = "SetStage" stage.Parent = root
stage.OnInvoke = function(name)
 if name == "track-change" then state.departures[1].track = "2"
 elseif name == "cancel" then state.departures[1].cancelled = true
 elseif name == "clear" then state.departures = {} state.arrivals = {}
 else error("Unknown fixture stage") end
 response.revision = name
 refresh()
 return HttpService:JSONEncode(state)
end
print("[JOP board test] Fixture ready; SetStage supports track-change, cancel, clear.")
