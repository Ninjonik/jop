/** Run the actual server and client signal sources with deterministic Roblox doubles. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const quote = (source: string) => `[====[${source}]====]`;
const server = readFileSync('roblox/ServerScriptService/JopBridge/SignalController.lua', 'utf8');
const client = readFileSync(
  'roblox/StarterPlayer/StarterPlayerScripts/JopSignalVisualController.client.lua',
  'utf8',
);
const harness = `
local function event()
  local listeners = {}
  return {
    Connect = function(_, callback) table.insert(listeners, callback) end,
    Fire = function(_, ...) for _, callback in ipairs(listeners) do callback(...) end end,
  }
end
local function instance(name, className)
  local result = { Name = name, ClassName = className, children = {}, attributes = {}, attributeEvents = {},
    DescendantAdded = event(), AncestryChanged = event(), Color = {}, Transparency = 0 }
  function result:IsA(kind) return kind == self.ClassName end
  function result:GetAttribute(name) return self.attributes[name] end
  function result:SetAttribute(name, value)
    if self.attributes[name] == value then return end
    self.attributes[name] = value
    if self.attributeEvents[name] then self.attributeEvents[name]:Fire() end
  end
  function result:GetAttributeChangedSignal(name)
    self.attributeEvents[name] = self.attributeEvents[name] or event()
    return self.attributeEvents[name]
  end
  function result:GetDescendants()
    local descendants = {}
    for _, child in ipairs(self.children) do
      table.insert(descendants, child)
      for _, descendant in ipairs(child:GetDescendants()) do table.insert(descendants, descendant) end
    end
    return descendants
  end
  function result:FindFirstChild(name, recursive)
    for _, child in ipairs(recursive and self:GetDescendants() or self.children) do
      if child.Name == name then return child end
    end
    return nil
  end
  function result:Add(child)
    child.Parent = self
    table.insert(self.children, child)
    local ancestor = self
    while ancestor do ancestor.DescendantAdded:Fire(child); ancestor = ancestor.Parent end
  end
  return result
end
local function load(source, environment)
  local chunk = assert(loadstring(source))
  setfenv(chunk, setmetatable(environment or {}, { __index = getfenv() }))
  return chunk()
end
local controller = load(${quote(server)})
for _, speed in ipairs({60, 80, 100}) do
  local head = instance("Sc", "Model")
  controller.Apply(head, "departure", "proceed" .. speed)
  local modes = head:GetAttribute("JOPResolvedSignalLampModes") .. ";"
  assert(string.find(modes, "z=on;", 1, true) and string.find(modes, "z2=off;", 1, true))
  assert(string.find(modes, string.format("r%d=on;", speed / 10), 1, true))
end
-- Execute all local-speed/next-speed combinations, including white repetition.
for _, speed in ipairs({40, 60, 80, 100}) do
  for _, expectation in ipairs({
    {"Caution", "z1", "on"}, {"Proceed", "z", "on"},
    {"Expect40", "z1", "blinkSlow"}, {"Expect60", "z1", "blinkFast"},
    {"Expect80", "z", "blinkSlow"}, {"Expect100", "z", "blinkFast"},
  }) do
    local head = instance("Sc", "Model")
    local aspect = "proceed" .. speed .. expectation[1]
    controller.Apply(head, "departure", aspect)
    local modes = head:GetAttribute("JOPResolvedSignalLampModes") .. ";"
    assert(string.find(modes, expectation[2] .. "=" .. expectation[3] .. ";", 1, true), aspect)
    assert(string.find(modes, "z2=on;", 1, true), aspect)
    assert(string.find(modes, string.format("r%d=on;", speed / 10), 1, true), aspect)
    if expectation[1] ~= "Proceed" then
      controller.Apply(head, "departure", aspect .. "Repeated")
      assert(string.find(head:GetAttribute("JOPResolvedSignalLampModes"), "b=on;", 1, true), aspect)
    end
  end
end
print("PASS: all main-signal speed combinations and steady-white repeated indications.")
local function render(signal)
  local services = {
    CollectionService = { GetTagged = function() return {signal} end, GetInstanceAddedSignal = function() return event() end },
    RunService = { RenderStepped = event() },
    Workspace = { GetServerTimeNow = function() return 0 end },
    TweenService = { Create = function(_, object, _, properties)
      return { Cancel = function() end, Play = function() for key, value in pairs(properties) do object[key] = value end end }
    end },
  }
  load(${quote(client)}, {
    game = { GetService = function(_, name) return assert(services[name], name) end },
    TweenInfo = { new = function() return {} end },
    Enum = { EasingStyle = { Sine = 1 }, EasingDirection = { InOut = 1 } },
    Color3 = { fromRGB = function(r,g,b) return {r=r,g=g,b=b} end },
  })
end
local function signal()
  local result = instance("S", "Model")
  result:SetAttribute("JOPResolvedSignalChangedAt", 0)
  controller.Apply(result, "entry", "caution")
  return result
end

-- A real turnout aspect must be fully cleared when replaced by unrestricted caution.
local complete = signal()
for _, name in ipairs({"z1", "z", "c", "b", "z2", "r4"}) do complete:Add(instance(name, "BasePart")) end
controller.Apply(complete, "entry", "proceed40Caution")
render(complete)
assert(complete:FindFirstChild("z2").Transparency == 0)
controller.Apply(complete, "entry", "caution")
assert(complete:FindFirstChild("z1").Transparency == 0)
assert(complete:FindFirstChild("z2").Transparency == 0.97)
assert(complete:FindFirstChild("r4").Transparency == 0.97)

-- Streaming can deliver the lower yellow after the signal tag and aspect attributes.
local streamed = signal()
streamed:Add(instance("z1", "BasePart"))
render(streamed)
local lowerYellow = instance("z2", "BasePart")
streamed:Add(lowerYellow)
assert(lowerYellow.Transparency == 0.97, "streamed lower yellow retained its default lit appearance for caution")
local glass = instance("Sklicko", "Decal")
lowerYellow:Add(glass)
assert(glass.Color3 and glass.Color3.r == 70, "streamed lower-yellow glass was not darkened")
controller.Apply(streamed, "entry", "proceed40Caution")
local indicator = instance("r4", "BasePart")
indicator.Transparency = 0.5
streamed:Add(indicator)
assert(indicator.Transparency == 0, "streamed speed indicator did not receive the current restricted aspect")
controller.Apply(streamed, "entry", "caution")
assert(lowerYellow.Transparency == 0.97 and indicator.Transparency == 0.97)

-- Aspect attributes can arrive before the transparency attributes they depend on.
local delayedAttributes = signal()
delayedAttributes.attributes.JOPResolvedSignalOpenTransparency = nil
delayedAttributes.attributes.JOPResolvedSignalClosedTransparency = nil
local topYellow = instance("z1", "BasePart")
topYellow.Transparency = 0.5
delayedAttributes:Add(topYellow)
render(delayedAttributes)
delayedAttributes:SetAttribute("JOPResolvedSignalOpenTransparency", 0)
delayedAttributes:SetAttribute("JOPResolvedSignalClosedTransparency", 0.97)
assert(topYellow.Transparency == 0, "late transparency attributes did not trigger rendering")
print("PASS: turnout-to-caution, streamed lamps/glass and delayed attribute replication.")
`;

const directory = mkdtempSync(path.join(tmpdir(), 'jop-signal-test-'));
try {
  const filename = path.join(directory, 'signals.spec.luau');
  writeFileSync(filename, harness);
  const result = spawnSync(process.argv[2] || process.env.LUAU_BIN || 'luau', [filename], {
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status || 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
