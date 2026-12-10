-- Runtime only: keep editor volumes visible, independent of bridge registration.
local bridge = script.Parent:WaitForChild("JopBridge")
local driver = require(bridge:WaitForChild("HardwareDriver"))
local linkName = require(bridge:WaitForChild("Config")).LinkValueName
local pending = {}
local sensorNames = {
	Occupancy = true, Straight = true, Diagonal = true, Lower = true, Upper = true,
	LowerStraight = true, LowerDiagonal = true, UpperStraight = true, UpperDiagonal = true,
}

local function hideLater(root)
	if pending[root] then return end
	pending[root] = true
	task.defer(function()
		pending[root] = nil
		if root:IsDescendantOf(workspace) then driver.HideOccupationSensors(root) end
	end)
end

local function inspect(instance)
	if instance.Name == linkName and instance:IsA("StringValue") then
		hideLater(instance.Parent)
	elseif instance:IsA("BasePart") and sensorNames[instance.Name] then
		local root = instance
		while root and root ~= workspace do
			local link = root:FindFirstChild(linkName)
			if link and link:IsA("StringValue") then hideLater(root); break end
			root = root.Parent
		end
	end
end

workspace.DescendantAdded:Connect(inspect)
for index, instance in ipairs(workspace:GetDescendants()) do
	if instance.Name == linkName and instance:IsA("StringValue") then inspect(instance) end
	if index % 1000 == 0 then task.wait() end
end
