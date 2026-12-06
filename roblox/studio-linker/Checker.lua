local Links = require(script.Parent.LinkModel)
local Checker = {}
-- Diagnostic hints for the existing HardwareDriver naming contract; these do
-- not derive occupancy, assign traversal states or change physical geometry.
local sensorNames = { Occupancy = true, Straight = true, Diagonal = true, Lower = true, Upper = true, LowerStraight = true, LowerDiagonal = true, UpperStraight = true, UpperDiagonal = true }
function Checker.scan(root, manifest, cancelled)
	local catalogue = Links.catalogue(manifest)
	local result = { issues = {}, linked = {}, scanned = 0, truncated = false }
	local linked, inspected = {}, {}
	local function issue(target, message, severity)
		if #result.issues < 500 then table.insert(result.issues, { target = target, message = message, severity = severity or "Kontrola" }) else result.truncated = true end
	end
	local function check(target)
		if inspected[target] then return end
		inspected[target] = true
		local links, problem = Links.read(target)
		if problem then issue(target, problem); return end
		local seen = {}
		for _, link in ipairs(links) do
			local key = Links.key(link)
			if seen[key] then issue(target, "Duplicitné prepojenie na tomto objekte.") end
			seen[key] = true
			local piece = catalogue[Links.pieceKey(link)]
			if piece then
				local invalid = Links.validateTarget(link, catalogue)
				if invalid then issue(target, invalid) else linked[Links.pieceKey(link)] = true end
				local capabilities = piece.capabilities
				if capabilities then
					local role = target:GetAttribute("JOPComponentType")
					if role == "signal" or role == "signalHead" then
						if not capabilities.signal and not link.signalRole and piece.type ~= "lineblockAhSig" then issue(target, "Rola návestidla nezodpovedá vybranému prvku.") end
					elseif role == "switch" or role == "switchMotor" or role == "switchFeedback" then
						if not capabilities.switch then issue(target, "Rola výhybky nezodpovedá vybranému prvku.") end
						if role == "switchFeedback" then
							if not table.find({ "main", "upper", "lower" }, target:GetAttribute("JOPControlSlot")) then issue(target, "Spätná väzba potrebuje JOPControlSlot: main, upper alebo lower.") end
							if target:GetAttribute("JOPPosition") == nil then issue(target, "Spätná väzba nemá atribút JOPPosition. Overte zapojenie motora.") end
						end
					elseif role == "levelCrossing" and not capabilities.levelCrossing then issue(target, "Rola priecestia nezodpovedá vybranému prvku.")
					elseif not role and capabilities.occupation then
						local foundSensor = target:IsA("BasePart") and sensorNames[target.Name]
						for name in pairs(sensorNames) do
							if foundSensor then break end
							local candidate = target:FindFirstChild(name, true)
							foundSensor = candidate and candidate:IsA("BasePart")
						end
						if not foundSensor then issue(target, "Prvok podporuje obsadenie, ale objekt nemá štandardne pomenované senzory. Skontrolujte názvy alebo nastavte rolu samostatného komponentu.") end
					end
				end
			else issue(target, "Cieľ nie je v načítaných plánoch. Načítajte príslušnú stanicu v JOP.", "Nenačítaný cieľ") end
		end
	end
	-- Incremental traversal avoids one giant GetDescendants allocation and yields
	-- regularly so Studio stays usable on large places.
	local queue = { root }
	while #queue > 0 do
		if cancelled() then return nil end
		local instance = table.remove(queue)
		result.scanned += 1
		if instance:FindFirstChild(Links.ValueName) then check(instance) end
		if instance:IsA("BasePart") and sensorNames[instance.Name] then
			local owner = instance
			while owner and owner ~= workspace and not owner:FindFirstChild(Links.ValueName) do owner = owner.Parent end
			if owner and owner:FindFirstChild(Links.ValueName) then check(owner)
			else issue(instance, "Senzor nemá prepojenie na sebe ani na nadradenom modeli.", "Neprepojený senzor") end
		end
		for _, child in ipairs(instance:GetChildren()) do table.insert(queue, child) end
		if result.scanned % 250 == 0 then task.wait() end
	end
	for key in pairs(linked) do table.insert(result.linked, key) end
	table.sort(result.linked)
	return result
end
return Checker
