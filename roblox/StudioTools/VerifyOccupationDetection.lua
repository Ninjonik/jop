-- Play-mode integration check; isolated probes, no HTTP or live train mutation.
return function(driver, curvedPart)
	local root = Instance.new("Model")
	root.Name = "JOPTemporaryOccupationQA"
	root.Parent = workspace
	local stop
	local function part(name, position, size)
		local value = Instance.new("Part")
		value.Name, value.Position, value.Size = name, position, size
		value.Anchored, value.CanCollide, value.CanTouch, value.CanQuery = true, false, true, true
		value.Transparency = 1
		value.Parent = root
		return value
	end
	local reports = {}
	local function observe(parts)
		reports = {}
		stop = driver.ObserveOccupation(root, function(report)
			table.insert(reports, report.occupied)
		end, { occupations = { { parts = parts } } })
	end
	local function last() return reports[#reports] end
	local ok, result = pcall(function()
		local base = Vector3.new(0, 10000, 0)
		local a = part("Occupancy", base, Vector3.new(10, 5, 10))
		local b = part("Occupancy", base + Vector3.new(8, 0, 0), Vector3.new(10, 5, 10))
		local vehicle = part("VehicleSensorQA", base, Vector3.new(2, 1, 2))
		vehicle:SetAttribute("JOPVehicleSensorId", "00000000-0000-4000-8000-000000000001")
		observe({a, b})
		assert(last() == true, "Initial overlap missed")
		task.wait(1.1)
		vehicle.Position = base + Vector3.new(8, 0, 0)
		task.wait(1.2)
		assert(last() == true, "Moving between volumes cleared the logical section")
		for _, occupied in ipairs(reports) do assert(occupied, "False gap during volume handover") end
		vehicle.Position = base + Vector3.new(30, 0, 0)
		task.wait(1.7)
		assert(last() == false, "Complete departure did not clear")
		local count = #reports
		stop(); stop = nil
		vehicle.Position = base
		task.wait(1.1)
		assert(#reports == count, "Disconnected observer kept reporting")

		assert(curvedPart and curvedPart:IsA("PartOperation"), "Pass an actual curved detector union")
		local params = OverlapParams.new()
		params.FilterType = Enum.RaycastFilterType.Include
		params.FilterDescendantsInstances = {vehicle}
		local hole, inside
		for _, x in ipairs({-0.3, 0, 0.3}) do
			for _, z in ipairs({-0.3, 0, 0.3}) do
				local position = curvedPart.CFrame * CFrame.new(curvedPart.Size.X*x, 0, curvedPart.Size.Z*z)
				vehicle.CFrame = position
				local box = #workspace:GetPartBoundsInBox(curvedPart.CFrame, curvedPart.Size, params) > 0
				local actual = #workspace:GetPartsInPart(curvedPart, params) > 0
				if box and not actual then hole = position end
				if actual then inside = position end
			end
		end
		assert(hole and inside, "Could not establish curved-sensor test positions")
		vehicle.CFrame = hole
		observe({curvedPart})
		task.wait(1.2)
		assert(last() == false, "Bounding-box empty space produced ghost occupancy")
		vehicle.CFrame = inside
		task.wait(1.2)
		assert(last() == true, "Periodic scan missed entry from a previously free section")
		vehicle.CFrame = hole
		task.wait(1.7)
		assert(last() == false, "Curved section retained ghost occupancy after departure")
		return { multiVolumeHandover = true, confirmedClear = true, disconnect = true,
			curvedBoundingBoxRejected = true, freeSectionRecovery = true }
	end)
	if stop then stop() end
	root:Destroy()
	assert(ok, result)
	return result
end
