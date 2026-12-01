-- Keep this Script and Runtime folder with the sample board models when moving the package.
local packageModel = script.Parent
local runtime = packageModel:WaitForChild("Runtime")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local StarterPlayerScripts = game:GetService("StarterPlayer"):WaitForChild("StarterPlayerScripts")
local Players = game:GetService("Players")

if not ReplicatedStorage:FindFirstChild("JopPassengerBoardTemplates") then
	local templates = runtime.JopPassengerBoardTemplates:Clone()
	templates.Parent = ReplicatedStorage
end
-- Install the packaged renderer before players join; also support inserting the package mid-session.
local existingClient = StarterPlayerScripts:FindFirstChild("JopPassengerBoardController")
if existingClient then existingClient:Destroy() end
local client = runtime.JopPassengerBoardController:Clone()
client.Parent = StarterPlayerScripts
for _, player in ipairs(Players:GetPlayers()) do
	local scripts = player:FindFirstChild("PlayerScripts")
	if scripts then
		local previous = scripts:FindFirstChild(client.Name)
		if previous then previous:Destroy() end
		client:Clone().Parent = scripts
	end
end

if tostring(game.PlaceId) == packageModel:GetAttribute("PreviewPlaceId") then
	-- The disconnected testing place uses local sample records and never contacts the backend.
	require(runtime.Preview).Start(require(runtime.JopBridge.PassengerBoards), packageModel)
	print("[JOP boards] Kolárovo preview started locally; no HTTP or MessagingService used.")
else
	local bridge = ServerScriptService:FindFirstChild("JopBridge")
	if not bridge then
		bridge = runtime.JopBridge:Clone()
		bridge.Name = "JopBridge"
		bridge.Parent = ServerScriptService
		bridge.Enabled = true
		print("[JOP boards] Installed bundled JopBridge. Its Config, HTTP access and Roblox Secret must match this place.")
	elseif not bridge:FindFirstChild("PassengerBoards") then
		warn("[JOP boards] Existing JopBridge is older: replace/update it with this package's Runtime.JopBridge before testing boards.")
	else
		print("[JOP boards] Using the existing JopBridge; keep it refreshed with the repository bridge updater.")
	end
end
