/** Run the actual board receiver in Luau; idle time must never fetch board data. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const source = readFileSync('roblox/ServerScriptService/JopBridge/PassengerBoards.lua', 'utf8');
const harness = `
local source = [====[${source}]====]
local now, jobs = 0, {}
local taskMock = {}
function taskMock.delay(delay, callback)
 local job = { at = now + delay, callback = callback }
 table.insert(jobs, job) return job
end
function taskMock.defer(callback) return taskMock.delay(0, callback) end
function taskMock.cancel(job) job.cancelled = true end
local function advance(target)
 local steps = 0
 while true do
  table.sort(jobs, function(a,b) return a.at < b.at end)
  if #jobs == 0 or jobs[1].at > target then break end
  local job = table.remove(jobs, 1) now = job.at
  if not job.cancelled then job.callback() end
  steps += 1 assert(steps < 50, "Unexpected receiver loop")
 end
 now = target
end
local function instance(class)
 local self = { ClassName = class, attributes = {}, children = {} }
 function self:FindFirstChild(name) for _,v in ipairs(self.children) do if v.Name == name then return v end end end
 function self:GetChildren() return table.clone(self.children) end
 function self:SetAttribute(name,value) self.attributes[name] = value end
 function self:IsA(name) return self.ClassName == name end
 function self:Destroy()
  if self.Parent then for i,v in ipairs(self.Parent.children) do if v == self then table.remove(self.Parent.children,i) break end end end
 end
 return setmetatable(self, { __newindex = function(t,k,v) rawset(t,k,v) if k == "Parent" and v then table.insert(v.children,t) end end })
end
local replicated = instance("ReplicatedStorage")
local signal = {Connect = function() return {Disconnect = function() end} end}
local services = { CollectionService = {GetTagged = function() return {} end, GetInstanceAddedSignal = function() return signal end, GetInstanceRemovedSignal = function() return signal end}, ReplicatedStorage = replicated, HttpService = { JSONEncode = function(_,value) return value.json or value end } }
local chunk = assert(loadstring(source))
setfenv(chunk, setmetatable({ workspace = {DescendantAdded = signal, DescendantRemoving = signal}, game = {GetService = function(_,name) return services[name] end},
 Instance = {new = instance}, task = taskMock, warn = function() end }, {__index = getfenv()}))
local module = chunk()
local count, failures, revision, refresh, reentrant = 0, 0, "one", nil, false
local api = {}
local reports = 0
function api:ReportPassengerBoards(_, stations) reports += 1 assert(#stations == 0) end
function api:PassengerBoards(_,previous)
 count += 1
 if failures > 0 then failures -= 1 error("temporary HTTP failure") end
 if reentrant then reentrant = false revision = "newer" refresh() end
 return { revision = revision, stations = previous ~= revision and {{stationId="kolarovo",json=revision}} or nil,
  clock = {secondOfDay=43200,serverUnixMs=now*1000} }
end
refresh = module.Start(api, "job", function() return true end)
advance(0)
assert(count == 1, "Startup must fetch exactly once")
advance(65)
assert(count == 1, "Idle time polled passenger boards")
assert(reports == 1, "Idle time polled board inventory")
refresh("one") assert(count == 1, "Unchanged heartbeat fetched boards")
revision = "two" refresh("two") assert(count == 2, "Changed heartbeat did not repair missed notification")
local folder=replicated:FindFirstChild("JopPassengerBoards")
assert(folder:FindFirstChild("kolarovo").Value == "two")
failures = 1 revision = "three" refresh()
assert(folder:FindFirstChild("kolarovo").Value == "two", "Failed fetch lost confirmed presentation")
advance(66) assert(count == 3, "Failure retried before backoff")
advance(68) assert(count == 4 and folder:FindFirstChild("kolarovo").Value == "three", "Failed event was not retried")
advance(100) assert(count == 4, "Successful retry kept polling")
reentrant = true refresh()
assert(count == 6 and folder:FindFirstChild("kolarovo").Value == "newer", "Event during a fetch was dropped")
local clockSample = folder.attributes.ClockSample
assert(clockSample.secondOfDay == 43200 and clockSample.serverUnixMs == 100000, "Atomic operating clock sample missing")
print("Passenger board receiver: startup, no idle polling, heartbeat repair, failed-event retry and in-flight event coalescing passed.")
`;
const directory = mkdtempSync(path.join(tmpdir(), 'jop-board-receiver-'));
try {
  const file = path.join(directory, 'test.luau');
  writeFileSync(file, harness);
  const result = spawnSync(process.argv[2] || 'luau', [file], { encoding: 'utf8' });
  process.stdout.write(result.stdout || '');
  process.stderr.write(result.stderr || '');
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
