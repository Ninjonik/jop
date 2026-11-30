-- One authoritative GUI template and cue catalogue for every RadioStation.
-- Original VO67 artwork is reused from the supplied model; no opaque icon panels.
local ServerStorage = game:GetService("ServerStorage")
local Presentation = {}
-- Uploaded cue IDs; see roblox/assets/gsm-r/README.md for the file mapping.
-- Empty IDs are deliberately silent; never use unrelated placeholder sounds.
Presentation.SoundIds = {
	PowerOn = "rbxassetid://121715072213879",
	Keypress = "rbxassetid://103006244294503",
	Registered = "rbxassetid://102252171117718",
	TerminalConnected = "rbxassetid://140453429525214",
	IncomingCall = "rbxassetid://121918070654511",
	OutgoingCall = "rbxassetid://140185814218495",
	CallConnected = "rbxassetid://121585564591692",
	CallEnded = "rbxassetid://111929605385207",
	Error = "rbxassetid://84083310540741",
	Emergency = "rbxassetid://101648102047519",
}

-- The authored VO67 SurfaceGui is the template. Do not rebuild its artwork,
-- fonts, spacing or menus in code. The original radios remain a fallback source.
function Presentation.Attach(radio)
	local part = radio:FindFirstChild("Part")
	if not part then return nil end
	local storage = ServerStorage:FindFirstChild("JopGsmR")
	if not storage then storage = Instance.new("Folder"); storage.Name = "JopGsmR"; storage.Parent = ServerStorage end
	local template = storage:FindFirstChild("SurfaceGui")
	local previous = part:FindFirstChild("SurfaceGui")
	if not template then
		if not previous then warn("[JOP][GSM-R] Missing authored SurfaceGui template"); return nil end
		template = previous:Clone(); template.Name = "SurfaceGui"; template.Parent = storage
	end
	local gui = template:Clone()
	if previous then gui.Face = previous.Face; previous:Destroy() end
	-- Physical buttons own interaction. Let LCD clicks reach the camera picker.
	gui.Active = false
	-- Repair the supplied dispatcher-symbol swap: hardware F9 is above F8.
	for _, page in ipairs(gui:GetChildren()) do
		local icons = page:FindFirstChild("Icons")
		local station = icons and icons:FindFirstChild("CallDispatcher")
		local traffic = icons and icons:FindFirstChild("CallTrafficDispatcher")
		if station and traffic and station.Position.Y.Scale < traffic.Position.Y.Scale then
			station.Position, traffic.Position = traffic.Position, station.Position
		end
	end
	gui.Parent = part
	return gui
end
function Presentation.Render(radio, vehicle)
	local gui = radio.Part:FindFirstChild("SurfaceGui")
	if not gui then return end
	local registered = vehicle.confirmed and type(vehicle.confirmed.binding) == "table"
	local communication = vehicle.communication or {}
	local inCall = type(communication.call) == "table" or type(communication.outgoingEmergency) == "table"
	local available = registered and communication.browserConnected == true and not vehicle.busy and not vehicle.uncertain
	for _, page in ipairs(gui:GetChildren()) do
		if not page:IsA("Frame") then continue end
		local main = page.Name == "MainScreen"
		-- The original shared header stays visible on entry/selection pages.
		-- Only contextual action icons below are gated by availability.
		if not main and page.Name ~= "StartUp" and page.Name ~= "JOPPoweredOff" then
			for _, name in ipairs({"RadioChannel", "FunctionCode", "Registrated", "Mode", "TrainNumberFrame"}) do
				local field = page:FindFirstChild(name)
				if field then field.Visible = true end
			end
		end
		local icons = page:FindFirstChild("Icons")
		if icons then
			for _, icon in ipairs(icons:GetChildren()) do
				if not icon:IsA("ImageLabel") then continue end
				local dial = icon.Image == "rbxassetid://18472287010"
				icon.Visible = main and (
					icon.Name == "regrestration" and not registered and not vehicle.busy
					or icon.Name == "deregestration" and registered and not vehicle.busy and not vehicle.uncertain and not inCall and vehicle.screen ~= "deregister"
					or (dial or icon.Name == "CallDispatcher") and available and not inCall and vehicle.screen ~= "deregister"
				) or false
			end
		end
	end
end
local function cue(radio, name)
	local id = Presentation.SoundIds[name]
	local part = radio:FindFirstChild("Part")
	if not part or not id or id == "" then return nil end
	local sound = part:FindFirstChild("JOPGsmR" .. name)
	if not sound then
		sound = Instance.new("Sound")
		sound.Name, sound.SoundId = "JOPGsmR" .. name, id
		sound.Volume = name == "Keypress" and .15 or .45
		sound.RollOffMinDistance, sound.RollOffMaxDistance = 3, 18
		sound.Parent = part
	end
	return sound
end
function Presentation.Play(vehicle, name)
	if not vehicle.powered then return end
	for radio in pairs(vehicle.radios) do
		local sound = cue(radio, name)
		if sound then sound:Stop(); sound:Play() end
	end
end
function Presentation.SyncAudio(radio, vehicle)
	local communication = vehicle.communication or {}
	local call = type(communication.call) == "table" and communication.call or nil
	local wanted = vehicle.powered and not vehicle.uncertain and call and call.phase == "ringing"
		and (call.incoming and "IncomingCall" or "OutgoingCall") or nil
	for _, name in ipairs({ "IncomingCall", "OutgoingCall" }) do
		local sound = cue(radio, name)
		if sound then
			if wanted == name then
				sound.Looped = true
				if not sound.IsPlaying then sound:Play() end
			else sound:Stop() end
		end
	end
end
function Presentation.StopAudio(radio)
	local part = radio:FindFirstChild("Part")
	if not part then return end
	for _, object in ipairs(part:GetChildren()) do
		if object:IsA("Sound") and string.sub(object.Name, 1, 7) == "JOPGsmR" then object:Stop() end
	end
end
return Presentation
