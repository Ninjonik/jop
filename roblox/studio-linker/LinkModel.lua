-- Authoring only. The runtime bridge remains the sole owner of live railway state.
local Http = game:GetService("HttpService")
local History = game:GetService("ChangeHistoryService")
local Run = game:GetService("RunService")
local Links = {}
Links.ValueName = "JOPPieceLinks"
local fields = { stationId = true, pieceId = true, traversalState = true, ahSection = true, signalRole = true }

function Links.pieceKey(link)
	return string.lower(link.stationId) .. "/" .. link.pieceId
end
function Links.key(link)
	return Http:JSONEncode({ string.lower(link.stationId), link.pieceId, link.traversalState or "", link.ahSection or "", link.signalRole or "" })
end
function Links.valid(link)
	if type(link) ~= "table" or type(link.stationId) ~= "string" or not link.stationId:match("^[%w:_%-]+$") or #link.stationId > 64
		or type(link.pieceId) ~= "string" or #link.pieceId == 0 or #link.pieceId > 128 then return false end
	if link.traversalState ~= nil and (type(link.traversalState) ~= "string" or #link.traversalState == 0 or #link.traversalState > 80) then return false end
	if link.ahSection ~= nil and link.ahSection ~= "whole" and link.ahSection ~= "near" and link.ahSection ~= "far" then return false end
	if link.signalRole ~= nil and link.signalRole ~= "distant" then return false end
	for name in pairs(link) do if not fields[name] then return false end end
	return true
end
function Links.read(target)
	local value
	for _, child in ipairs(target:GetChildren()) do
		if child.Name == Links.ValueName then
			if value then return nil, "Viac hodnôt JOPPieceLinks na jednom objekte." end
			value = child
		end
	end
	if not value then return {} end
	if not value:IsA("StringValue") then return nil, "JOPPieceLinks musí byť StringValue." end
	if value.Value == "" then return {} end
	-- JSONDecode accepts objects too; only an actual JSON array is a link list.
	if not value.Value:match("^%s*%[") then return nil, "Prepojenia musia byť JSON pole." end
	local ok, decoded = pcall(Http.JSONDecode, Http, value.Value)
	if not ok or type(decoded) ~= "table" then return nil, "Neplatný JSON prepojení." end
	for _, link in ipairs(decoded) do if not Links.valid(link) then return nil, "Neplatné alebo nepodporované polia prepojenia. Použite Nahradiť až po kontrole." end end
	return decoded
end
function Links.fingerprint(target)
	local values = {}
	for _, child in ipairs(target:GetChildren()) do
		if child.Name == Links.ValueName then table.insert(values, { child, child:IsA("StringValue") and child.Value or child.ClassName }) end
	end
	return values
end
local function sameFingerprint(a, b)
	if #a ~= #b then return false end
	for i, entry in ipairs(a) do if entry[1] ~= b[i][1] or entry[2] ~= b[i][2] then return false end end
	return true
end
function Links.catalogue(manifest)
	local result = {}
	for _, piece in ipairs(manifest.pieces or {}) do result[Links.pieceKey(piece)] = piece end
	return result
end
function Links.describe(link, catalogue)
	local piece = catalogue[Links.pieceKey(link)]
	local label = piece and piece.label or ("Nenačítaný prvok " .. link.pieceId)
	local detail = link.ahSection or link.signalRole or link.traversalState
	return link.stationId .. " · " .. label .. (detail and (" · " .. detail) or "")
end
function Links.validateTarget(link, catalogue)
	if not Links.valid(link) then return "Neplatný formát prepojenia." end
	local piece = catalogue[Links.pieceKey(link)]
	if not piece then return "Prvok nie je v načítanom pláne. Načítajte jeho stanicu v JOP." end
	if link.traversalState and not table.find(piece.traversals, link.traversalState) then return "Priechod nepatrí k tomuto prvku." end
	if link.ahSection and (not piece.ahArrangement or ((piece.ahArrangement == "single") ~= (link.ahSection == "whole"))) then return "Rola detektora nezodpovedá oddielom AH." end
	if link.signalRole and piece.type ~= "lineblockAhSig" then return "Predzvesť vyžaduje oddielové návestidlo AH." end
	return nil
end
function Links.targets(selection)
	local result, seen = {}, {}
	for _, instance in ipairs(selection) do
		if instance:IsDescendantOf(workspace) and (instance:IsA("BasePart") or instance:IsA("Model") or instance:IsA("Folder")) and not seen[instance] then
			seen[instance] = true; table.insert(result, instance)
		end
	end
	return result
end
-- Precompute every replacement before recording, then apply without yielding.
-- The preview stores exact Instances and values, so changed selections cannot
-- redirect an already approved edit onto different objects.
function Links.preview(targets, mode, incoming, catalogue, removeKey)
	assert(not (Run.RunState ~= Enum.RunState.Stopped), "Prepojovač je dostupný iba v edit mode.")
	assert(#targets > 0, "Vyberte časti alebo modely v Studiu.")
	assert(#targets <= 500, "Naraz môžete upraviť najviac 500 objektov.")
	if mode == "append" or mode == "replace" then
		assert(#incoming > 0, "Vyberte prvky v JOP alebo pridajte cieľ v tomto paneli.")
		for _, link in ipairs(incoming) do local problem = Links.validateTarget(link, catalogue); assert(not problem, problem) end
	end
	local plan = { entries = {}, mode = mode, added = 0, removed = 0, malformed = 0 }
	for _, target in ipairs(targets) do
		local before, problem = Links.read(target)
		assert(not problem or mode == "replace" or mode == "clear", target.Name .. ": " .. (problem or ""))
		if problem then plan.malformed += 1 end
		local after, seen = {}, {}
		if mode ~= "replace" and mode ~= "clear" then
			for _, link in ipairs(before or {}) do
				if mode ~= "remove" or Links.key(link) ~= removeKey then table.insert(after, link); seen[Links.key(link)] = true end
			end
		end
		if mode == "append" or mode == "replace" then
			for _, link in ipairs(incoming) do
				if not seen[Links.key(link)] then table.insert(after, table.clone(link)); seen[Links.key(link)] = true end
			end
		end
		local beforeKeys, afterKeys = {}, {}
		for _, link in ipairs(before or {}) do beforeKeys[Links.key(link)] = true end
		for _, link in ipairs(after) do afterKeys[Links.key(link)] = true end
		local added, removed = 0, 0
		for key in pairs(afterKeys) do if not beforeKeys[key] then added += 1 end end
		for key in pairs(beforeKeys) do if not afterKeys[key] then removed += 1 end end
		local encoded = #after > 0 and Http:JSONEncode(after) or nil
		local oldValue = target:FindFirstChild(Links.ValueName)
		if problem or added > 0 or removed > 0 or #(before or {}) ~= #after or (#after == 0 and oldValue) then
			table.insert(plan.entries, { target = target, before = Links.fingerprint(target), encoded = encoded, oldLinks = before or {}, newLinks = after })
			plan.added += added; plan.removed += removed
		end
	end
	return plan
end
function Links.setup(targets, changes)
	assert(Run.RunState == Enum.RunState.Stopped, "Príprava je dostupná iba v edit mode.")
	assert(#targets > 0 and #targets <= 500, "Vyberte 1 až 500 objektov.")
	local plan = { entries = {}, mode = "setup", added = 0, removed = 0, malformed = 0 }
	for _, target in ipairs(targets) do
		if changes.name then assert(target:IsA("BasePart"), "Pomenovanie senzora je určené iba pre vybrané časti, nie modely.") end
		local beforeAttributes = {}
		for name in pairs(changes.attributes or {}) do beforeAttributes[name] = { value = target:GetAttribute(name) } end
		table.insert(plan.entries, { target = target, before = Links.fingerprint(target), setup = changes, beforeName = target.Name, beforeAttributes = beforeAttributes, oldLinks = {}, newLinks = {} })
	end
	return plan
end
function Links.apply(plan)
	assert(not (Run.RunState ~= Enum.RunState.Stopped), "Úpravy počas Play alebo simulácie sú vypnuté.")
	for _, entry in ipairs(plan.entries) do
		assert(entry.target:IsDescendantOf(workspace), "Objekt už nie je v koľajisku. Vytvorte nový náhľad.")
		assert(sameFingerprint(entry.before, Links.fingerprint(entry.target)), "Prepojenia sa zmenili. Vytvorte nový náhľad.")
		if entry.setup then
			assert(entry.target.Name == entry.beforeName, "Názov objektu sa zmenil. Vytvorte nový náhľad.")
			for name, previous in pairs(entry.beforeAttributes) do assert(entry.target:GetAttribute(name) == previous.value, "Atribúty sa zmenili. Vytvorte nový náhľad.") end
		end
	end
	if #plan.entries == 0 then return end
	local recording = History:TryBeginRecording("JopLinker", "JOP · úprava prepojení")
	assert(recording, "Studio teraz nemôže začať Undo záznam. Dokončite inú úpravu a zopakujte akciu.")
	local ok, problem = pcall(function()
		for _, entry in ipairs(plan.entries) do
			if entry.setup then
				if entry.setup.name then entry.target.Name = entry.setup.name end
				for name, value in pairs(entry.setup.attributes or {}) do entry.target:SetAttribute(name, value ~= false and value or nil) end
			else
				for _, child in ipairs(entry.target:GetChildren()) do if child.Name == Links.ValueName then child:Destroy() end end
				if entry.encoded then
					local value = Instance.new("StringValue"); value.Name = Links.ValueName; value.Value = entry.encoded; value.Parent = entry.target
				end
			end
		end
	end)
	History:FinishRecording(recording, ok and Enum.FinishRecordingOperation.Commit or Enum.FinishRecordingOperation.Cancel)
	assert(ok, tostring(problem))
end
return Links
