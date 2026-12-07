-- Run at final verification with LinkModel loaded in edit mode. All fixtures
-- remain unparented; this exercises authoring plans without changing the place.
return function(Links)
	local folder = Instance.new("Folder")
	folder.Name = "JopLinkerIsolatedFixture"
	local function save(value)
		folder:ClearAllChildren()
		local links = Instance.new("StringValue"); links.Name = "JOPPieceLinks"; links.Value = game:GetService("HttpService"):JSONEncode(value); links.Parent = folder
	end
	local a = { stationId = "station-a", pieceId = "track-a" }
	local b = { stationId = "station-b", pieceId = "track-b", ahSection = "near" }
	local catalogue = Links.catalogue({ pieces = {
		{ stationId = a.stationId, pieceId = a.pieceId, type = "track", label = "1", traversals = {} },
		{ stationId = b.stationId, pieceId = b.pieceId, type = "lineblockAhSig", label = "AH", traversals = {}, ahArrangement = "split" },
	} })
	local ok, failure = pcall(function()
		save({ a })
		local appended = Links.preview({ folder }, "append", { a, b, b }, catalogue)
		assert(#appended.entries == 1 and #appended.entries[1].newLinks == 2, "Append must retain A, add B once")
		assert(appended.added == 1 and appended.removed == 0)
		assert(#Links.read(folder) == 1, "Preview must never mutate objects")
		save({ a, b })
		local replaced = Links.preview({ folder }, "replace", { a }, catalogue)
		assert(#replaced.entries[1].newLinks == 1 and replaced.removed == 1, "Replace must remove links from other stations")
		local removed = Links.preview({ folder }, "remove", {}, catalogue, Links.key(a))
		assert(#removed.entries[1].newLinks == 1 and Links.key(removed.entries[1].newLinks[1]) == Links.key(b))
		local cleared = Links.preview({ folder }, "clear", {}, catalogue)
		assert(cleared.entries[1].encoded == nil and cleared.removed == 2)
		folder.JOPPieceLinks.Value = "not-json"
		assert(not pcall(Links.preview, { folder }, "append", { a }, catalogue), "Malformed existing links must block append")
		assert(Links.preview({ folder }, "replace", { a }, catalogue).malformed == 1)
		assert(Links.validateTarget({ stationId = b.stationId, pieceId = b.pieceId, ahSection = "whole" }, catalogue), "Split AH must reject whole")
		assert(Links.validateTarget({ stationId = a.stationId, pieceId = a.pieceId, signalRole = "distant" }, catalogue), "Distant role must reject track")
		save({ a, a })
		assert(#Links.preview({ folder }, "replace", { a }, catalogue).entries[1].newLinks == 1, "Replace must deduplicate old copies")
		local setup = Links.setup({ folder }, { attributes = { JOPComponentType = "signal" } })
		assert(setup.mode == "setup" and folder:GetAttribute("JOPComponentType") == nil)
	end)
	folder:Destroy()
	assert(ok, failure)
	return "PASS: append, multi-station replace, individual removal, clear, malformed protection, AH roles, deduplication and setup preview"
end
