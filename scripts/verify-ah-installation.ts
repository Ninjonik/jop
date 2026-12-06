/** Deterministic contract checks for the optional, read-only Studio installer diagnostic. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const source = readFileSync('roblox/StudioTools/ValidateAhInstallation.lua', 'utf8');
const registrySource = readFileSync('roblox/ServerScriptService/JopBridge/InstanceRegistry.lua', 'utf8');
const harness = `
local records = {}
local chunk = assert(loadstring([====[${source}]====]))
setfenv(chunk, setmetatable({
  game = {GetService=function() return {JSONDecode=function(_, text)
    if not records[text] then error("invalid JSON") end
    return records[text]
  end} end},
  task = {wait=function() end},
}, {__index=getfenv()}))
local validate = chunk()
local a, b = {stationId="a",pieceId="a-panel"}, {stationId="b",pieceId="b-panel"}
local function link(endpoint, section, role)
  return {stationId=endpoint.stationId,pieceId=endpoint.pieceId,ahSection=section,signalRole=role}
end
local function fixture(links, properties)
  properties = properties or {}
  local model = {}
  function model:GetFullName() return properties.name or "Fixture" end
  function model:GetAttribute(name)
    if name == "JOPComponentType" then return properties.signal and "signal" or nil end
    if name == "JOPAhDetectorId" then return properties.id end
  end
  function model:GetDescendants()
    if properties.noVolume then return {} end
    return {{Name="Occupancy", Anchored=true, CanCollide=properties.collide or false, CanTouch=true,
      IsA=function(_, kind) return kind == "BasePart" end,
      GetFullName=function() return "Fixture.Occupancy" end}}
  end
  local text = tostring(#records + 1) .. tostring(model)
  records[text] = links
  local value = {Name="JOPPieceLinks",Value=text,Parent=model}
  function value:IsA(kind) return kind == "StringValue" end
  function value:GetFullName() return "Fixture.JOPPieceLinks" end
  return value
end
local function check(variant, values)
  return validate({variant=variant,a=a,b=b,root={GetDescendants=function() return values end}})
end
assert(not check("ah82a",{}).ok, "No detector must not pass")
assert(check("ah82a",{fixture({link(a,"whole"),link(b,"whole")})}).ok, "Valid whole-line pair rejected")
assert(not check("ah82a",{fixture({link(a,"whole")})}).ok, "One-ended detector accepted")
assert(not check("ah82a",{fixture({link(a,"near"),link(b,"far")})}).ok, "Split links accepted as AH-82A")
assert(not check("ah82a",{fixture({link(a,"whole"),link(b,"whole")},{noVolume=true})}).ok, "Missing volumes accepted")
assert(not check("ah82a",{fixture({link(a,"whole"),link(b,"whole")},{collide=true})}).ok, "Solid volume accepted")
assert(not check("ah82a",{
  fixture({link(a,"whole"),link(b,"whole")},{id="duplicate"}),
  fixture({link(a,"whole"),link(b,"whole")},{id="duplicate"}),
}).ok, "Duplicate detector identity accepted")
local function split()
  return {
    fixture({link(a,"near"),link(b,"far")}),
    fixture({link(a,"far"),link(b,"near")}),
    fixture({link(a)},{signal=true,noVolume=true}),
    fixture({link(b)},{signal=true,noVolume=true}),
  }
end
assert(check("ah83",split()).ok, "Valid split installation rejected")
local missingHead=split();table.remove(missingHead,4)
assert(not check("ah83",missingHead).ok, "Missing head accepted")
local wrongPair=split();wrongPair[2]=fixture({link(a,"near"),link(b,"near")})
assert(not check("ah83",wrongPair).ok, "Mismatched near roles accepted")
local sharedTrack=split();sharedTrack[1]=fixture({link(a,"near"),link(b,"far"),{stationId="a",pieceId="existing-track"}})
assert(check("ah83",sharedTrack).ok, "Existing ordinary track link must remain usable alongside AH")
local sharedApproach=fixture({link(a,"whole"),link(b,"whole"),{stationId="a",pieceId="existing-premain"}})
assert(check("ah82a",{sharedApproach}).ok, "Existing predzvest link must remain usable alongside AH")
local wrongBlock=split();wrongBlock[1]=fixture({link(a,"near"),link(b,"far"),{stationId="other",pieceId="other-ah",ahSection="near"}})
assert(not check("ah83",wrongBlock).ok, "Extra AH link to another block accepted")
local onlyDistant=split();onlyDistant[4]=fixture({link(b,nil,"distant")},{signal=true,noVolume=true})
assert(not check("ah83",onlyDistant).ok, "Distant substituted for intermediate main head")
print("PASS: 14 read-only AH installation checker contracts")

-- Sensor geometry disappearing must not be interpreted as the train clearing.
local function geometryScenario(isAh)
  local listeners = {}
  local event = {}
  function event:Connect(fn)
    local entry = {active=true,fn=fn};table.insert(listeners,entry)
    return {Disconnect=function() entry.active=false end}
  end
  function event:Fire(value)
    for _, entry in ipairs(listeners) do if entry.active then entry.fn(value) end end
  end
  local volume, unrelated = {}, {}
  local links = {link(a,isAh and "whole" or nil),link(b,isAh and "whole" or nil)}
  local http = {JSONDecode=function() return links end, GenerateGUID=function() return "detector-id" end}
  local registryChunk=assert(loadstring([====[${registrySource}]====]))
  setfenv(registryChunk,setmetatable({game={GetService=function() return http end},warn=function() end},{__index=getfenv()}))
  local Registry=registryChunk()
  local attributes={}
  local model={DescendantRemoving=event}
  function model:FindFirstChild() return {Value="links",IsA=function() return true end} end
  function model:GetAttribute(name) return attributes[name] end
  function model:SetAttribute(name,value) attributes[name]=value end
  function model:GetFullName() return "DetectorFixture" end
  local emit
  local reports={}
  local driver={
    DescribeInstance=function() return {hasOccupations=true,occupations={{parts={volume}}}} end,
    ObserveOccupation=function(_,callback) emit=callback;callback({occupied=false});return function() end end,
    ObserveSwitchFeedback=function() return function() end end,
  }
  local registry=Registry.new({LinkValueName="JOPPieceLinks"},driver,function(_,report) table.insert(reports,report) end,function() end)
  registry:_refresh(model)
  assert(#reports==2 and not reports[2].occupied, "Initial clear evidence missing")
  event:Fire(unrelated)
  assert(#reports==2,"Removing unrelated decoration invalidated detection")
  event:Fire(volume)
  if isAh then
    assert(#reports==4 and reports[4].unknown and reports[4].occupied,"Lost AH volume falsely remained clear")
    emit({occupied=false})
    assert(#reports==4,"Clear sampler overwrote latched missing-volume evidence")
  else
    assert(#reports==2,"AH geometry guard changed RPB behaviour")
    emit({occupied=true,vehicles={{sensorId="wagon"}}})
    assert(reports[4].vehicles[1].sensorId=="wagon" and not reports[4].unknown,"RPB telemetry changed")
  end
  registry:_remove(model)
  local before=#reports
  event:Fire(volume)
  assert(#reports==before,"Removed detector retained geometry listeners")
end
geometryScenario(true)
geometryScenario(false)
print("PASS: AH geometry loss is latched unknown, unrelated parts and RPB remain unaffected, listeners cleaned")
`;
const directory = mkdtempSync(path.join(tmpdir(), 'jop-ah-installation-'));
try {
  const filename = path.join(directory, 'installation.spec.luau');
  writeFileSync(filename, harness);
  const result = spawnSync(process.argv[2] || process.env.LUAU_BIN || 'luau', [filename], {
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status || 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
