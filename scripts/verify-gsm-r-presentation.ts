/** Execute the real presentation module with an instance/audio double. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const source = readFileSync('roblox/ServerScriptService/JopBridge/GsmRPresentation.lua', 'utf8');
const harness = `
local methods = {}
local function instance(class)
  local props = {ClassName=class, Name=class, children={}, attributes={}, IsPlaying=false, starts=0}
  return setmetatable({}, {
    __index=function(_,key)
      if methods[key] then return methods[key] end
      if props[key] ~= nil then return props[key] end
      for _,child in ipairs(props.children) do if child.Name==key then return child end end
    end,
    __newindex=function(self,key,value)
      if key=="Parent" then
        if props.Parent then for i,child in ipairs(props.Parent.children) do if child==self then table.remove(props.Parent.children,i); break end end end
        if value then table.insert(value.children,self) end
      end
      props[key]=value
    end,
  })
end
function methods:IsA(class) return self.ClassName==class end
function methods:GetChildren() return self.children end
function methods:FindFirstChild(name) for _,child in ipairs(self.children) do if child.Name==name then return child end end end
function methods:SetAttribute(name,value) self.attributes[name]=value end
function methods:GetAttribute(name) return self.attributes[name] end
function methods:Destroy() self.Parent=nil end
function methods:Clone()
  local result=instance(self.ClassName)
  for _,key in ipairs({"Name","Face","Position","Size","Image","Text","BackgroundTransparency","FontFace","PixelsPerStud","SizingMode"}) do result[key]=self[key] end
  for key,value in pairs(self.attributes) do result:SetAttribute(key,value) end
  for _,child in ipairs(self.children) do child:Clone().Parent=result end
  return result
end
function methods:Play() self.IsPlaying=true; self.starts+=1 end
function methods:Stop() self.IsPlaying=false end
local storage=instance("ServerStorage")
local chunk=assert(loadstring([====[${source}]====]))
setfenv(chunk,setmetatable({
  game={GetService=function(_,name) assert(name=="ServerStorage");return storage end},
  Instance={new=instance}, Color3={fromRGB=function(r,g,b)return {r,g,b}end},
  Vector2={new=function(x,y)return {x,y}end}, UDim2={fromScale=function(x,y)return {x,y}end},
  Enum={Font={RobotoMono="mono"},ScaleType={Fit="fit"},NormalId={Back="back"},SurfaceGuiSizingMode={FixedSize="fixed"}},
},{__index=getfenv()}))
local presentation=chunk()
local function child(parent,class,name)
  local result=instance(class);result.Name=name;result.Parent=parent;return result
end
local function radio(face)
  local model=instance("Model");model.Name="RadioStation"
  local part=child(model,"Part","Part")
  if face then
    local gui=child(part,"SurfaceGui","SurfaceGui");gui.Face=face
    gui.PixelsPerStud=600;gui.SizingMode="original-pixels-per-stud"
    for _,pageName in ipairs({"MainScreen","Registration_NumberEntering","Registration_HVselection"}) do
      local page=child(gui,"Frame",pageName)
      child(page,"Frame","VolumeBar");child(page,"Frame","Stripes")
      for _,name in ipairs({"RadioChannel","FunctionCode","TrainNumberFrame","Registrated","Mode"}) do child(page,"Frame",name) end
      local icons=child(page,"Frame","Icons")
      for _,name in ipairs({"regrestration","deregestration","CallDispatcher","CallTrafficDispatcher","CallElectricalDispatcher","ManouveringMode"}) do child(icons,"ImageLabel",name) end
      icons.CallDispatcher.Position={Y={Scale=.03}}
      icons.CallTrafficDispatcher.Position={Y={Scale=.27}}
      local dial=child(icons,"ImageLabel","GroupCall");dial.Image="rbxassetid://18472287010"
    end
    local caption=child(gui.MainScreen,"TextLabel","GSMRcountry")
    caption.FontFace="original-authored-pixel-font";caption.Position={.559,.164}
    child(gui.Registration_HVselection,"Frame","HVNumbers")
  end
  return model
end
local first,second=radio("front"),radio()
local a=presentation.Attach(first)
local template=storage.JopGsmR.SurfaceGui
local b=presentation.Attach(second)
assert(storage.JopGsmR.SurfaceGui==template,"Reuse the authored template")
assert(a~=b and a~=template and b~=template,"Cabins get independent rendered copies")
assert(a.Face=="front" and b.Face=="front","Keep the authored physical face")
assert(a.MainScreen.GSMRcountry.FontFace=="original-authored-pixel-font")
assert(a.MainScreen.GSMRcountry.Position[1]==.559,"Do not redesign authored geometry")
assert(a.PixelsPerStud==600 and a.SizingMode=="original-pixels-per-stud")
assert(a.Registration_HVselection.HVNumbers and a.MainScreen.VolumeBar and a.MainScreen.Stripes)
assert(a.Active==false,"LCD clicks reach the camera picker")
assert(a.MainScreen.Icons.CallDispatcher.Position.Y.Scale==.27,"Station dispatcher must align with F8")
local vehicle={powered=true,radios={[first]=true,[second]=true},screen="main",communication={browserConnected=true},confirmed={binding={}}}
presentation.Render(first,vehicle)
assert(not a.MainScreen.Icons.regrestration.Visible and a.MainScreen.Icons.deregestration.Visible)
assert(a.MainScreen.Icons.GroupCall.Visible and a.MainScreen.Icons.CallDispatcher.Visible)
assert(not a.MainScreen.Icons.CallTrafficDispatcher.Visible and not a.MainScreen.Icons.ManouveringMode.Visible)
for _,page in ipairs({a.Registration_NumberEntering,a.Registration_HVselection}) do
  assert(page.RadioChannel.Visible and page.FunctionCode.Visible and page.Registrated.Visible)
  assert(page.Mode.Visible and page.TrainNumberFrame.Visible,"Entry/menu screens retain their shared header")
  for _,icon in ipairs(page.Icons:GetChildren())do assert(not icon.Visible)end
end
vehicle.confirmed.binding=nil;presentation.Render(first,vehicle)
assert(a.MainScreen.Icons.regrestration.Visible and not a.MainScreen.Icons.deregestration.Visible)
assert(not a.MainScreen.Icons.GroupCall.Visible and not a.MainScreen.Icons.CallDispatcher.Visible)
vehicle.confirmed.binding={};vehicle.screen="deregister";presentation.Render(first,vehicle)
assert(not a.MainScreen.Icons.deregestration.Visible)
vehicle.screen="main";vehicle.communication.call={incoming=true,phase="ringing"}
-- Empty IDs must remain harmless and silent.
presentation.SoundIds.IncomingCall=""
presentation.SoundIds.OutgoingCall=""
presentation.SyncAudio(first,vehicle);assert(not first.Part:FindFirstChild("JOPGsmRIncomingCall"))
presentation.SoundIds.IncomingCall="test-incoming"
presentation.SoundIds.OutgoingCall="test-outgoing"
presentation.SoundIds.Registered="test-registered"
presentation.SyncAudio(first,vehicle)
local ring=first.Part.JOPGsmRIncomingCall
assert(ring.IsPlaying and ring.Looped and ring.RollOffMaxDistance==18)
presentation.SyncAudio(first,vehicle);assert(ring.starts==1,"Polling must not restart ringing")
vehicle.communication.call.incoming=false;presentation.SyncAudio(first,vehicle)
assert(not ring.IsPlaying and first.Part.JOPGsmROutgoingCall.IsPlaying)
vehicle.communication.call.phase="connected";presentation.SyncAudio(first,vehicle)
assert(not first.Part.JOPGsmROutgoingCall.IsPlaying)
vehicle.communication.call.phase="ringing";vehicle.uncertain=true;presentation.SyncAudio(first,vehicle)
assert(not first.Part.JOPGsmROutgoingCall.IsPlaying,"Outage stops stale ringing")
vehicle.uncertain=false;presentation.SyncAudio(first,vehicle)
vehicle.powered=false;presentation.SyncAudio(first,vehicle)
assert(not first.Part.JOPGsmROutgoingCall.IsPlaying,"Power off stops loops")
presentation.Play(vehicle,"Registered");assert(not first.Part:FindFirstChild("JOPGsmRRegistered"))
vehicle.powered=true;presentation.Play(vehicle,"Registered")
assert(first.Part.JOPGsmRRegistered.starts==1 and second.Part.JOPGsmRRegistered.starts==1)
presentation.StopAudio(first);assert(not first.Part.JOPGsmRRegistered.IsPlaying)
print("Actual GSM-R presentation: shared template, legacy GUI fallback, original transparent icons, state legends, spatial cues and ringing transitions passed.")
`;
const directory = mkdtempSync(path.join(tmpdir(), 'jop-gsmr-presentation-'));
try {
  const file = path.join(directory, 'verify.luau');
  writeFileSync(file, harness);
  const result = spawnSync(process.argv[2] || 'luau', [file], { encoding: 'utf8' });
  process.stdout.write(result.stdout || '');
  process.stderr.write(result.stderr || '');
  if (result.error) throw result.error;
  process.exitCode = result.status || 0;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
