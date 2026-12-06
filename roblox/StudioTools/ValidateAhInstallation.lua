-- Read-only commissioning check. Does not report occupation or change railway state.
-- require(game.ServerStorage.JopAhTools.ValidateAhInstallation)({
--   variant = "ah82a", a = {stationId="...", pieceId="..."},
--   b = {stationId="...", pieceId="..."},
-- })
local HttpService = game:GetService("HttpService")

return function(options)
	assert(options and (options.variant == "ah82a" or options.variant == "ah83"), "Choose ah82a or ah83")
	assert(options.a and options.b, "Provide both endpoint IDs copied from the Linker")
	local function key(link)
		assert(type(link.stationId) == "string" and type(link.pieceId) == "string", "Invalid endpoint IDs")
		return link.stationId .. "\0" .. link.pieceId
	end
	local a, b = key(options.a), key(options.b)
	assert(a ~= b, "The endpoints must be different")
	local result = {ok=false, errors={}, warnings={}, detectors={}, signals={}}
	local counts = {whole=0, nearA=0, nearB=0}
	local ids = {}
	local function fail(message) table.insert(result.errors, message) end
	for index, value in ipairs((options.root or workspace):GetDescendants()) do
		if index % 1000 == 0 then task.wait() end
		if not value:IsA("StringValue") or value.Name ~= "JOPPieceLinks" then continue end
		if not string.find(value.Value, "%S") then continue end
		local ok, links = pcall(HttpService.JSONDecode, HttpService, value.Value)
		if not ok or type(links) ~= "table" then
			table.insert(result.warnings, value:GetFullName() .. ": invalid link JSON; inspect separately")
			continue
		end
		local selected = {}
		for _, link in ipairs(links) do
			if type(link) == "table" and type(link.stationId) == "string" and type(link.pieceId) == "string" then
				local endpoint = link.stationId .. "\0" .. link.pieceId
				if endpoint == a or endpoint == b then table.insert(selected, link) end
			end
		end
		if #selected == 0 then continue end
		local model = value.Parent
		local path = model:GetFullName()
		local byEndpoint, detector = {}, false
		for _, link in ipairs(selected) do
			local endpoint = key(link)
			if byEndpoint[endpoint] then fail(path .. ": duplicate endpoint link") end
			byEndpoint[endpoint] = link
			if link.ahSection then detector = true end
		end
		if detector then
			local left, right = byEndpoint[a], byEndpoint[b]
			for _, link in ipairs(links) do
				if type(link) == "table" and link.ahSection then
					local endpoint = type(link.stationId) == "string" and type(link.pieceId) == "string"
						and (link.stationId .. "\0" .. link.pieceId)
					if endpoint ~= a and endpoint ~= b then fail(path .. ": AH link belongs to another block") end
				end
			end
			if #links > #selected then
				table.insert(result.warnings, path .. ": existing non-AH links retained; verify they are the intended track/premain links in the station plan")
			end
			if #selected ~= 2 or not left or not right then
				fail(path .. ": detector must contain both selected AH endpoint links exactly once")
			elseif options.variant == "ah82a" then
				if left.ahSection ~= "whole" or right.ahSection ~= "whole" then
					fail(path .. ": AH-82A needs whole + whole")
				else counts.whole += 1 end
			elseif left.ahSection == "near" and right.ahSection == "far" then
				counts.nearA += 1
			elseif left.ahSection == "far" and right.ahSection == "near" then
				counts.nearB += 1
			else fail(path .. ": AH-83 needs A-near/B-far or A-far/B-near") end
			local volumes = 0
			for _, part in ipairs(model:GetDescendants()) do
				if part:IsA("BasePart") and part.Name == "Occupancy" then
					volumes += 1
					if not part.Anchored or part.CanCollide or not part.CanTouch then
						fail(part:GetFullName() .. ": use anchored, non-colliding, touch-enabled Occupancy volumes")
					end
				end
			end
			if volumes == 0 then fail(path .. ": no Occupancy volumes") end
			local id = model:GetAttribute("JOPAhDetectorId")
			if type(id) == "string" and id ~= "" then
				if ids[id] then fail(path .. ": duplicated detector ID also used by " .. ids[id]) end
				ids[id] = path
			end
			table.insert(result.detectors, {path=path, volumes=volumes, sourceId=id})
		else
			if options.variant == "ah82a" then fail(path .. ": AH-82A has no physical intermediate signal") end
			if #links ~= 1 then fail(path .. ": link each AH signal head to one receiving endpoint") end
			local kind = model:GetAttribute("JOPComponentType")
			if kind ~= "signal" and kind ~= "signalHead" then fail(path .. ": set JOPComponentType to signal") end
			table.insert(result.signals, {path=path, endpoint=key(selected[1]), distant=selected[1].signalRole == "distant"})
		end
	end
	if options.variant == "ah82a" then
		if counts.whole == 0 then fail("Missing whole-line AH-82A detector with both endpoint links") end
	else
		if counts.nearA == 0 or counts.nearB == 0 then fail("Missing one or both AH-83 section detector groups") end
		for _, endpoint in ipairs({options.a, options.b}) do
			local found = false
			for _, signal in ipairs(result.signals) do
				if signal.endpoint == key(endpoint) and not signal.distant then found = true end
			end
			if not found then fail("Missing intermediate signal towards " .. endpoint.stationId) end
		end
	end
	table.insert(result.warnings, "This checks link structure only. Verify detector coverage, VehicleSensors, website topology, entry-signal links and actual train clearance in a playtest.")
	result.ok = #result.errors == 0
	return result
end
