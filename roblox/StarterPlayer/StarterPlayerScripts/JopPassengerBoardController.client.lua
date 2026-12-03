-- Presentation only. Timetables, delays, cancellations and track decisions belong to DIS.
local CollectionService = game:GetService("CollectionService")
local HttpService = game:GetService("HttpService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local folder = ReplicatedStorage:WaitForChild("JopPassengerBoards")
local templates = ReplicatedStorage:WaitForChild("JopPassengerBoardTemplates")
local boards, stations, valueConnections = {}, {}, {}

-- Train fields use native text at every distance; fixed fields retain authored styling.
local green = Color3.fromRGB(228, 215, 12) -- #E4D70CFF (opaque RGBA)
local red = Color3.fromRGB(255, 0, 0)
local regularFont, boldFont, expressFont = "regular", "bold", "italic"
local premiumFont = "boldItalic"
local premiumCategory = { IC = true, EC = true, SC = true }
-- ŽSR GVD 2025/26 §3.1: Ex/R families; REX and Zr belong to Os.
local higherCategory = { SC = true, EC = true, EN = true, IC = true, Ex = true,
	R = true, RR = true, ER = true, railjet = true, rj = true, rjx = true,
	RJ = true, IN = true, NJ = true }
local matrixRows = 12
local atlasCharacters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz :.,-–—/?!()+%&'\"=°ÁÄČĎÉÍĹĽŇÓÔÖŔŘŠŤÚŮÜÝŽáäčďéíĺľňóôöŕřšťúůüýž"
local glyphWidths = { 6, 6, 6, 6, 6, 6, 6, 6, 4, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 5, 6, 6, 2, 3, 6, 3, 6, 6, 6, 6, 6, 5, 6, 5, 6, 6, 6, 6, 6, 6, 4, 2, 2, 3, 4, 4, 4, 6, 6, 2, 4, 4, 6, 6, 6, 2, 4, 6, 4, 6, 6, 6, 7, 6, 4, 6, 7, 6, 6, 6, 6, 6, 6, 6, 7, 6, 6, 6, 6, 6, 6, 6, 6, 7, 6, 4, 4, 4, 6, 6, 6, 6, 5, 5, 6, 6, 6, 6, 6, 6, 6 }
local glyphs = {}
local glyphIndex = 0
for _, codepoint in utf8.codes(atlasCharacters) do
	glyphIndex += 1
	glyphs[codepoint] = { index = glyphIndex - 1, width = glyphWidths[glyphIndex] }
end
local composedLetters = {
	["Á"] = "Á",
	["Ä"] = "Ä",
	["Č"] = "Č",
	["Ď"] = "Ď",
	["É"] = "É",
	["Í"] = "Í",
	["Ĺ"] = "Ĺ",
	["Ľ"] = "Ľ",
	["Ň"] = "Ň",
	["Ó"] = "Ó",
	["Ô"] = "Ô",
	["Ö"] = "Ö",
	["Ŕ"] = "Ŕ",
	["Ř"] = "Ř",
	["Š"] = "Š",
	["Ť"] = "Ť",
	["Ú"] = "Ú",
	["Ů"] = "Ů",
	["Ü"] = "Ü",
	["Ý"] = "Ý",
	["Ž"] = "Ž",
	["á"] = "á",
	["ä"] = "ä",
	["č"] = "č",
	["ď"] = "ď",
	["é"] = "é",
	["í"] = "í",
	["ĺ"] = "ĺ",
	["ľ"] = "ľ",
	["ň"] = "ň",
	["ó"] = "ó",
	["ô"] = "ô",
	["ö"] = "ö",
	["ŕ"] = "ŕ",
	["ř"] = "ř",
	["š"] = "š",
	["ť"] = "ť",
	["ú"] = "ú",
	["ů"] = "ů",
	["ü"] = "ü",
	["ý"] = "ý",
	["ž"] = "ž",
}
local function normalizeText(value)
	for decomposed, composed in pairs(composedLetters) do value = value:gsub(decomposed, composed) end
	return value:gsub("\194\160", " ") -- Non-breaking spaces from imported timetables.
end
local textStates = {}
local function nativeOpacity(native, transparency)
	if native then native.TextTransparency = transparency end
end
local function nativeStyle(native, style)
	-- One native representation at every viewing distance.
	native.FontFace = Font.new("rbxasset://fonts/families/RobotoMono.json",
		(style == boldFont or style == premiumFont) and Enum.FontWeight.Bold or Enum.FontWeight.Regular,
		(style == expressFont or style == premiumFont) and Enum.FontStyle.Italic or Enum.FontStyle.Normal)
	native.TextXAlignment = Enum.TextXAlignment.Left
	native.TextYAlignment = Enum.TextYAlignment.Center
	native.TextScaled = true
	native.TextColor3 = green
	-- A very light outline prevents thin native strokes from disappearing against
	-- the panel, without turning the long-distance text into white outlined type.
	native.TextStrokeColor3 = Color3.fromRGB(19, 18, 4)
	native.TextStrokeTransparency = 0.75
end
local function matrixGeometry(label)
	local pitch = label.AbsoluteSize.Y * 0.94 / matrixRows
	if pitch <= 0 then return 0, 0, 1 end
	local row = label.Parent
	local phase = row and row:GetAttribute("JOPBoardRow") and (label.AbsolutePosition.X - row.AbsolutePosition.X) % pitch or 0
	local start = phase > 0.001 and pitch - phase or 0
	return pitch, phase, math.max(1, math.floor((label.AbsoluteSize.X - start) / pitch))
end
local function underline(label, state)
	local line = label:FindFirstChild("CategoryUnderline")
	if not line then return end
	local current, previous = state.nativeCurrent, state.nativePrevious
	local brightness = math.max(current and 1 - current.TextTransparency or 0,
		previous and previous.Visible and 1 - previous.TextTransparency or 0)
	line.Visible = state.underlined == true and state.value ~= ""
	line.BackgroundColor3 = red line.BackgroundTransparency = 1 - brightness
	line.ZIndex = label.ZIndex + 5
	-- Train text is left aligned. Follow its rendered bounds, not its field width.
	local width = current and math.min(current.TextBounds.X, label.AbsoluteSize.X) or 0
	line.AnchorPoint = Vector2.new(0, 1)
	line.Position = UDim2.fromScale(0, 0.93)
	line.Size = UDim2.fromOffset(width, math.max(3, math.round(label.AbsoluteSize.Y * 0.055)))
end
local function stateFor(label)
	local state = textStates[label]
	if state then return state end
	state = { generation = 0 }
	if label:GetAttribute("JOPDotMatrix") then
		local function makeNative(name)
			local native = Instance.new("TextLabel")
			native.Name = name native.BackgroundTransparency = 1
			native.Size = UDim2.fromScale(1, 1) native.Position = UDim2.fromScale(0, 0)
			native.ZIndex = label.ZIndex + 3 native.Visible = false
			native.RichText = false native.Text = "" native.TextTransparency = 1
			native.Parent = label
			return native
		end
		state.nativePrevious = makeNative("PragotronNativePrevious")
		state.nativeCurrent = makeNative("PragotronNativeCurrent")
	end
	textStates[label] = state
	if state.nativeCurrent then
		state.textBoundsChanged = state.nativeCurrent:GetPropertyChangedSignal("TextBounds"):Connect(function()
			underline(label, state)
		end)
	end
	state.resized = label:GetPropertyChangedSignal("AbsoluteSize"):Connect(function()
		underline(label, state)
	end)
	state.destroying = label.Destroying:Connect(function()
		state.generation += 1
		state.resized:Disconnect()
		if state.textBoundsChanged then state.textBoundsChanged:Disconnect() end
		textStates[label] = nil
	end)
	return state
end
local function nativeText(label, value)
	local state = stateFor(label)
	if state.value == value then return end
	state.value = value state.generation += 1
	local generation = state.generation
	task.spawn(function()
		-- Fixed title fields retain their authored font and colour; clock uses board green.
		if state.clock then label.TextColor3 = green end
		for _, alpha in ipairs({0.3, 0.65, 1}) do
			if state.generation ~= generation or not label.Parent then return end
			label.TextTransparency = alpha task.wait(0.078)
		end
		if state.generation ~= generation or not label.Parent then return end
		label.Text = state.clock and value:gsub(":", state.colonMarkup) or value
		if value == "" then return end
		for _, alpha in ipairs({0.65, 0.3, 0}) do
			if state.generation ~= generation or not label.Parent then return end
			label.TextTransparency = alpha task.wait(0.078)
		end
	end)
end
local function text(label, value, style, underlined)
	if not label or not label:IsA("TextLabel") then return end
	if not label:GetAttribute("JOPDotMatrix") then nativeText(label, value) return end
	style = style or regularFont
	underlined = underlined == true
	local state = stateFor(label)
	if state.value == value and state.style == style and state.underlined == underlined then return end
	state.value, state.style, state.underlined = value, style, underlined
	state.generation += 1
	local generation = state.generation
	local current, previous = state.nativeCurrent, state.nativePrevious
	previous.Text, previous.TextTransparency = current.Text, current.TextTransparency
	nativeStyle(previous, state.nativeStyle or style)
	current.Text, current.TextTransparency = value, 1
	nativeStyle(current, style)
	current.Visible = true
	previous.Visible = previous.Text ~= ""
	state.nativeStyle = style
	label.TextTransparency = 1 label.Text = value
	label:SetAttribute("JOPDistanceRendering", "native")
	local oldOpacity = previous.TextTransparency
	task.spawn(function()
		for _, progress in ipairs({0.2, 0.4, 0.6, 0.8, 1}) do
			if state.generation ~= generation or not label.Parent then return end
			nativeOpacity(previous, oldOpacity + (1 - oldOpacity) * progress)
			nativeOpacity(current, 1 - progress)
			underline(label, state)
			task.wait(0.085)
		end
		if state.generation ~= generation or not label.Parent then return end
		previous.Text, previous.TextTransparency, previous.Visible = "", 1, false
		underline(label, state)
	end)
end
local trainFields = { Category = true, Departure = true, Destination = true,
	Direction = true, Operator = true, Track = true, Delay = true }
local function prepareLabel(label)
	if not label:IsA("TextLabel") or label:GetAttribute("JOPBoardTextStyled") then return end
	local role = label.Name == "SIGN" and label.Parent and label.Parent.Parent and label.Parent.Parent.Name or label.Name
	if not trainFields[role] then return end
	label:SetAttribute("JOPBoardTextStyled", true)
	label:SetAttribute("JOPDotMatrix", true)
	label.TextColor3 = green label.TextStrokeTransparency = 1 label.RichText = false
	label.TextTransparency = 1 label.ClipsDescendants = true
	label.Font = Enum.Font.Arcade
	local surface = label:FindFirstAncestorWhichIsA("SurfaceGui")
	if surface then surface.LightInfluence = 0 surface.Brightness = 1 end
	if role == "Category" and not label:FindFirstChild("CategoryUnderline") then
		local line = Instance.new("Frame")
		line.Name = "CategoryUnderline" line.BorderSizePixel = 0
		line.AnchorPoint = Vector2.new(0.5, 1) line.Position = UDim2.fromScale(0.5, 0.98)
		line.BackgroundColor3 = red line.BackgroundTransparency = 1 line.Visible = false
		line.Parent = label
	end
end
local function prepareText(root)
	for _, label in ipairs(root:GetDescendants()) do prepareLabel(label) end
end
local renderBoard
local function sign(root, field)
	local part = root and root:FindFirstChild(field)
	local gui = part and (part:FindFirstChild("SurfaceGui") or part:FindFirstChild("GUI"))
	return gui and gui:FindFirstChild("SIGN")
end
local clockSample
local function readClockSample()
	local encoded = folder:GetAttribute("ClockSample")
	if type(encoded) == "string" then
		local ok, sample = pcall(HttpService.JSONDecode, HttpService, encoded)
		if ok and type(sample) == "table" and type(sample.secondOfDay) == "number"
			and type(sample.serverUnixMs) == "number" then clockSample = sample end
	end
end
folder:GetAttributeChangedSignal("ClockSample"):Connect(readClockSample)
readClockSample()
local function clockSeconds()
	-- The two-number JSON sample is replicated atomically, including after an admin time jump.
	local second = clockSample and clockSample.secondOfDay or folder:GetAttribute("SecondOfDay")
	local sampleTime = clockSample and clockSample.serverUnixMs / 1000 or folder:GetAttribute("SampleTime")
	if type(second) ~= "number" or type(sampleTime) ~= "number" then return nil end
	return (second + workspace:GetServerTimeNow() - sampleTime) % 86400
end
local function clockText(seconds)
	return string.format("%02d:%02d", math.floor(seconds / 3600), math.floor(seconds / 60) % 60)
end
local function renderClock(label, seconds)
	if not label then return end
	local state = stateFor(label)
	state.clock = true
	state.colonMarkup = math.floor(seconds) % 2 == 0 and '<font transparency="0">:</font>' or '<font transparency="1">:</font>'
	label.RichText = true
	-- Font transparency keeps the colon's width, so blinking never shifts the digits.
	local displayed = label.ContentText
	if displayed:match("^%d%d:%d%d$") then
		local formatted = displayed:gsub(":", state.colonMarkup)
		if label.Text ~= formatted then label.Text = formatted end
	end
	nativeText(label, clockText(seconds))
end
local function bindValue(value)
	if not value:IsA("StringValue") or valueConnections[value] then return end
	local function decode()
		local ok, station = pcall(HttpService.JSONDecode, HttpService, value.Value)
		if ok and type(station) == "table" then
			stations[value.Name] = station
			local seconds = clockSeconds()
			if renderBoard and seconds then
				for board, state in pairs(boards) do
					if board:GetAttribute("JOPStationId") == value.Name then renderBoard(board, state, seconds) end
				end
			end
		end
	end
	valueConnections[value] = value.Changed:Connect(decode)
	decode()
end
folder.ChildAdded:Connect(bindValue)
folder.ChildRemoved:Connect(function(value)
	stations[value.Name] = nil
	if valueConnections[value] then valueConnections[value]:Disconnect() valueConnections[value] = nil end
end)
for _, value in ipairs(folder:GetChildren()) do bindValue(value) end

local function removeBoard(board)
	local state = boards[board]
	if not state then return end
	for _, row in pairs(state.rows) do row:Destroy() end
	for _, connection in ipairs(state.connections) do connection:Disconnect() end
	boards[board] = nil
end
local function addBoard(board)
	if boards[board] then return end
	local state = { rows = {}, connections = {}, dirty = true }
	prepareText(board)
	boards[board] = state
	-- Streaming can deliver the model before its GUI descendants.
	table.insert(state.connections, board.DescendantAdded:Connect(function(descendant)
		if descendant:IsA("TextLabel") then
			state.dirty = true prepareLabel(descendant)
		elseif descendant:IsA("SurfaceGui") then state.dirty = true end
	end))
	table.insert(state.connections, board:GetAttributeChangedSignal("JOPStationId"):Connect(function() state.dirty = true end))
end
for _, tag in ipairs({"JopStationBoard", "JopPlatformBoard"}) do
	CollectionService:GetInstanceAddedSignal(tag):Connect(addBoard)
	CollectionService:GetInstanceRemovedSignal(tag):Connect(removeBoard)
	for _, board in ipairs(CollectionService:GetTagged(tag)) do addBoard(board) end
end

-- Hardware columns are fixed. Prefer word boundaries; split a single oversized
-- word only when necessary, always on UTF-8 codepoints rather than bytes.
local function matrixCapacity(label)
	local _, _, capacity = matrixGeometry(label)
	return capacity
end
local function textColumns(value, style)
	local columns = 0
	for _, codepoint in utf8.codes(value) do
		columns += (glyphs[codepoint] or glyphs[string.byte("?")]).width + ((style == expressFont or style == premiumFont) and 2 or 0)
	end
	return columns
end
local function matrixPages(value, capacity, style)
	local pages, page, columns = {}, "", 0
	local space = glyphs[32].width
	for word in value:gmatch("%S+") do
		local width = textColumns(word, style)
		if page ~= "" and columns + space + width > capacity then
			table.insert(pages, page) page, columns = "", 0
		end
		if page ~= "" then page ..= " " columns += space end
		for _, codepoint in utf8.codes(word) do
			local glyphWidth = (glyphs[codepoint] or glyphs[string.byte("?")]).width + ((style == expressFont or style == premiumFont) and 2 or 0)
			if columns + glyphWidth > capacity and page ~= "" then
				table.insert(pages, page) page, columns = "", 0
			end
			page ..= utf8.char(codepoint) columns += glyphWidth
		end
	end
	if page ~= "" then table.insert(pages, page) end
	return pages
end
local function matrixPage(label, value, seconds, style)
	if not label or value == "" or not label:GetAttribute("JOPDotMatrix") then return value end
	value = normalizeText(value)
	local capacity = matrixCapacity(label)
	local state = stateFor(label)
	if state.pageSource ~= value or state.pageCapacity ~= capacity or state.pageStyle ~= style then
		state.pages = matrixPages(value, capacity, style)
		state.pageSource, state.pageCapacity, state.pageStyle = value, capacity, style
	end
	return #state.pages > 0 and state.pages[math.floor(seconds / 3) % #state.pages + 1] or ""
end
local function viaPage(label, via, seconds)
	if not label or #via == 0 then return "" end
	local capacity, signature = matrixCapacity(label), table.concat(via, "\0")
	local state = stateFor(label)
	if state.viaSource ~= signature or state.viaCapacity ~= capacity then
		local pages = {}
		for _, station in ipairs(via) do
			for _, page in ipairs(matrixPages(normalizeText(station), capacity)) do table.insert(pages, page) end
		end
		state.viaPages, state.viaSource, state.viaCapacity = pages, signature, capacity
	end
	-- A long station gets all its pages before moving to the next station.
	return #state.viaPages > 0 and state.viaPages[math.floor(seconds / 1.5) % #state.viaPages + 1] or ""
end
local function renderTrain(root, train, seconds, platform)
	local function label(field)
		return platform and sign(root, field) or root:FindFirstChild(field)
	end
	local function display(field, value, style, underlined)
		local target = label(field)
		text(target, matrixPage(target, value, seconds, style), style, underlined)
	end
	local category = train and train.category or ""
	local higher = higherCategory[category] == true
	display("Category", category, premiumCategory[category] and premiumFont or higher and expressFont or boldFont, higher)
	display("Operator", train and "ZSSK" or "")
	display("Departure", train and train.time:sub(1, 5) or "", regularFont)
	display("Destination", train and train.destination or "", boldFont)
	display("Track", train and train.track or "")
	display("Delay", train and (not train.cancelled and train.delay > 0 and tostring(train.delay) or "") or "")
	local via = train and train.via or {}
	local direction = viaPage(label("Direction"), via, seconds)
	if train and train.cancelled then direction = "Odrieknutý" end
	display("Direction", direction)
	local departure = label("Departure")
	if departure then
		local untilDeparture = train and (train.expectedMinute * 60 - seconds) or math.huge
		if untilDeparture < -43200 then untilDeparture += 86400 end
		local flash = train and not train.cancelled and train.atStation and train.track ~= "" and untilDeparture >= 0 and untilDeparture <= 120
		local visible = not flash or math.floor(seconds * 2) % 2 == 0
		if departure.Visible ~= visible then departure.Visible = visible end
	end
end

renderBoard = function(board, state, seconds)
	local station = stations[board:GetAttribute("JOPStationId")]
	local platform = CollectionService:HasTag(board, "JopPlatformBoard")
	if platform then
		local data = board:FindFirstChild("Data")
		if not data then return end
		local train
		local track = tostring(board:GetAttribute("JOPTrack") or board.Name)
		local group = station and station.displayGroups and station.displayGroups["platform:" .. track]
		for _, candidate in ipairs(group or (station and station.departures) or {}) do
			if candidate.track == track and not candidate.cancelled then train = candidate break end
		end
		for _, side in ipairs(data:GetChildren()) do
			renderTrain(side, train, seconds, true)
			renderClock(sign(side, "Time"), seconds)
			text(sign(side, "StationName"), station and station.name or "")
			text(sign(side, "TrackNumber"), track)
		end
		return
	end
	renderClock(sign(board, "Time"), seconds)
	local trainsPart = board:FindFirstChild("Trains")
	local gui = trainsPart and trainsPart:FindFirstChild("GUI")
	local list = gui and gui:FindFirstChild("List")
	if not list then return end
	if state.dirty then
		state.dirty = false
		for _, child in ipairs(list:GetChildren()) do
			if child:IsA("Frame") and not child:GetAttribute("JOPBoardRow") then child:Destroy() end
		end
		local backgrounds = gui:FindFirstChild("BackgroundList")
		local background = templates:FindFirstChild("BackgroundTemplate")
		local backgroundCount = 0
		if backgrounds then
			for _, child in ipairs(backgrounds:GetChildren()) do if child:IsA("Frame") then backgroundCount += 1 end end
		end
		if backgrounds and background and backgroundCount ~= math.clamp(board:GetAttribute("MaxTrains") or 5, 1, 100) then
			for _, child in ipairs(backgrounds:GetChildren()) do if child:IsA("Frame") then child:Destroy() end end
			for i = 1, math.clamp(board:GetAttribute("MaxTrains") or 5, 1, 100) do
				local copy = background:Clone() copy.LayoutOrder = i copy.Parent = backgrounds
			end
		end
	end
	local mode = board:GetAttribute("JOPBoardMode") == "arrivals" and "arrivals" or "departures"
	local rows = station and ((station.displayGroups and station.displayGroups[mode]) or station[mode]) or {}
	local limit = math.clamp(board:GetAttribute("MaxTrains") or 5, 1, 100)
	-- Stable slots let replacement, reordering and removal fade without inserting extra layout rows.
	for index = 1, limit do
		local row = state.rows[index]
		if not row or row.Parent ~= list then
			if row then row:Destroy() end
			local template = templates:FindFirstChild("TrainTemplate")
			if not template then return end
			row = template:Clone() row.Name = "Row" .. index row:SetAttribute("JOPBoardRow", true)
			prepareText(row)
			for _, label in ipairs(row:GetDescendants()) do
				if label:IsA("TextLabel") then label.Text = "" label.TextTransparency = 1 end
			end
			row.LayoutOrder = index row.Visible = true
			state.rows[index] = row row.Parent = list
		end
		renderTrain(row, rows[index], seconds, false)
	end
	for index, row in pairs(state.rows) do
		if index > limit then row:Destroy() state.rows[index] = nil end
	end
end
-- Two updates per second serve every board; no per-train tasks or server GUI ticking.
while true do
	local seconds = clockSeconds()
	if seconds then
		for board, state in pairs(boards) do
			if board:IsDescendantOf(workspace) then renderBoard(board, state, seconds) end
		end
	end
	local current = clockSeconds()
	-- Align local presentation to shared half-second boundaries rather than accumulating waits.
	task.wait(current and math.max(0.01, 0.5 - current % 0.5) or 0.5)
end
