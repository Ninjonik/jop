-- JOP Linker / local Studio plugin. Never install under game services.
local Selection = game:GetService("Selection")
local Run = game:GetService("RunService")
local Http = game:GetService("HttpService")
local History = game:GetService("ChangeHistoryService")
local CoreGui = game:GetService("CoreGui")
local Links = require(script.LinkModel)
local Design = require(script.Design)
local Checker = require(script.Checker)
local colors = Design.colors
local toolbar = plugin:CreateToolbar("JOP")
local toggle = toolbar:CreateButton("JopLinker", "Prepojenie koľajiska s JOP · iba edit mode", "", "JOP Linker")
toggle.ClickableWhenViewportHidden = true
local alive, active, collapsed = true, false, false
local manifest = { pieces = {}, selection = {} }
local catalogue, staged, plan, scanResult = {}, {}, nil, nil
local token, api, revision = nil, nil, -1
local tab, mode = "Prepojiť", "append"
local scanGeneration, dirty, polling = 0, true, false
local linkWatchers = {}
local selectedRefreshQueued = false
local selectedConnections, connections = {}, {}
local render, refreshSelection, scan, setActive
local renderGeneration = 0
local sceneRevision = 0
local boundPlace, boundUniverse = nil, nil
local statusText = "Vyberte časti v Studiu. Pripojte JOP alebo vložte prepojenia cez nastavenia."
local gui = Design.create("ScreenGui", { Name = "JopLinkerOverlay", ResetOnSpawn = false, ZIndexBehavior = Enum.ZIndexBehavior.Sibling, DisplayOrder = 20, IgnoreGuiInset = false, Enabled = false }, CoreGui)
local panel = Design.create("Frame", { Name = "ToolPalette", AnchorPoint = Vector2.new(1, 0), Position = UDim2.new(1, -16, 0, 16), Size = UDim2.new(1, -32, 1, -32), BackgroundColor3 = colors.surface, BackgroundTransparency = 0.06, BorderSizePixel = 0 }, gui)
Design.create("UISizeConstraint", { MaxSize = Vector2.new(400, 780), MinSize = Vector2.new(220, 180) }, panel)
Design.round(panel, 8)
Design.create("UIStroke", { Color = colors.border, Thickness = 1, Transparency = 0.2 }, panel)
local caption = Design.create("TextLabel", { BackgroundColor3 = colors.accent, BorderSizePixel = 0, Size = UDim2.new(1, 0, 0, 40), Text = "   JOP Linker · EDIT", TextColor3 = colors.text, TextSize = 15, Font = Enum.Font.BuilderSansBold, TextXAlignment = Enum.TextXAlignment.Left }, panel)
Design.round(caption, 8)
local collapse = Design.button(caption, "−", function() collapsed = not collapsed; render() end)
collapse.Size = UDim2.fromOffset(32, 28); collapse.Position = UDim2.new(1, -72, 0, 6)
local close = Design.button(caption, "×", function() setActive(false) end)
close.Size = UDim2.fromOffset(28, 28); close.Position = UDim2.new(1, -34, 0, 6)
local tabs = Design.create("Frame", { BackgroundTransparency = 1, Position = UDim2.fromOffset(12, 48), Size = UDim2.new(1, -24, 0, 32) }, panel)
Design.create("UIListLayout", { FillDirection = Enum.FillDirection.Horizontal, Padding = UDim.new(0, 4), SortOrder = Enum.SortOrder.LayoutOrder }, tabs)
local body = Design.create("ScrollingFrame", { BackgroundTransparency = 1, BorderSizePixel = 0, Position = UDim2.fromOffset(12, 92), Size = UDim2.new(1, -24, 1, -168), CanvasSize = UDim2.new(), AutomaticCanvasSize = Enum.AutomaticSize.Y, ScrollBarThickness = 4, ScrollBarImageColor3 = colors.muted, ScrollingDirection = Enum.ScrollingDirection.Y }, panel)
Design.padding(body, 2); Design.stack(body, 12)
local footerContainer = Design.create("ScrollingFrame", { BackgroundColor3 = colors.field, BorderSizePixel = 0, Position = UDim2.new(0, 8, 1, -68), Size = UDim2.new(1, -16, 0, 60), CanvasSize = UDim2.new(), AutomaticCanvasSize = Enum.AutomaticSize.Y, ScrollBarThickness = 4, ScrollingDirection = Enum.ScrollingDirection.Y }, panel)
Design.padding(footerContainer, 8); Design.round(footerContainer)
local footer = Design.create("TextLabel", { BackgroundTransparency = 1, Size = UDim2.new(1, -6, 0, 40), AutomaticSize = Enum.AutomaticSize.Y, Text = statusText, TextColor3 = colors.muted, Font = Enum.Font.BuilderSans, TextSize = 12, TextWrapped = true, TextXAlignment = Enum.TextXAlignment.Left, TextYAlignment = Enum.TextYAlignment.Top }, footerContainer)
local adornments = Design.create("Folder", { Name = "JopLinkerHighlights" }, CoreGui)
local function notify(text, failure)
	statusText = tostring(text); footer.Text = statusText
	footer.TextColor3 = failure and Color3.fromRGB(255, 170, 170) or colors.muted
end
local function guard(callback)
	return function(...)
		if not alive then return end
		if (Run.RunState ~= Enum.RunState.Stopped) then notify("Úpravy počas Play alebo simulácie sú vypnuté.", true); return end
		local ok, failure = pcall(callback, ...)
		if not ok then notify(failure, true) end
	end
end
local function watch(signal, callback)
	local connection = signal:Connect(callback); table.insert(connections, connection); return connection
end
local function targets() return Links.targets(Selection:Get()) end
local function markDirty()
	dirty = true; sceneRevision += 1
end
local function watchLinkValue(instance)
	if not instance:IsA("StringValue") or instance.Name ~= Links.ValueName or linkWatchers[instance] then return end
	linkWatchers[instance] = instance.Changed:Connect(markDirty)
end
local function highlight(instances)
	adornments:ClearAllChildren()
	for index, instance in ipairs(instances) do
		if index > 100 then break end
		if instance:IsA("BasePart") or instance:IsA("Model") then
			Design.create("Highlight", { Adornee = instance, FillColor = colors.accent, FillTransparency = 0.85, OutlineColor = Color3.fromRGB(120, 209, 255), DepthMode = Enum.HighlightDepthMode.AlwaysOnTop }, adornments)
		end
	end
end
local function setStage(nextLinks)
	staged = {}; local seen = {}
	for _, link in ipairs(nextLinks) do if not seen[Links.key(link)] then table.insert(staged, table.clone(link)); seen[Links.key(link)] = true end end
	plan = nil; render()
end
local function prepare(nextMode, removeKey)
	plan = Links.preview(targets(), nextMode, staged, catalogue, removeKey)
	if #plan.entries == 0 then notify("Bez zmien. Vybrané objekty už majú tieto prepojenia."); plan = nil else notify("Skontrolujte náhľad a potvrďte zmenu. Ctrl/Cmd+Z ju vráti späť.") end
	render()
end
local function objectLabel(instance)
	return instance:GetFullName():gsub("^Workspace%.", "")
end
local function inspect(parent)
	local current = targets()
	if #current > 500 then Design.label(parent, "Vyberte najviac 500 objektov na prehľad a úpravu."); return end
	Design.label(parent, "Vybrané objekty: " .. #current, true)
	Design.label(parent, "Úpravy sa týkajú presne vybraných objektov. Prepojenia modelu sa zobrazujú aj pri výbere jeho časti.")
	local groups, groupOrder = {}, {}
	for _, target in ipairs(current) do
		local links, problem = Links.read(target)
		local role = target:GetAttribute("JOPComponentType")
		local slot = target:GetAttribute("JOPControlSlot")
		if role or slot then Design.label(parent, target.Name .. " · " .. tostring(role or "automatická rola") .. (slot and (" · " .. slot) or "")) end
		if problem then Design.label(parent, target.Name .. " · " .. problem) end
		for _, link in ipairs(links or {}) do
			local key = Links.key(link)
			if not groups[key] then groups[key] = { link = link, owners = {} }; table.insert(groupOrder, key) end
			table.insert(groups[key].owners, target)
		end
		local ancestor = target.Parent
		while ancestor and ancestor ~= workspace do
			if ancestor:FindFirstChild(Links.ValueName) then
				local owner = ancestor
				Design.button(parent, "Prepojenia nadradeného modelu · " .. owner.Name .. " →", guard(function() Selection:Set({ owner }) end))
				local inherited, inheritedProblem = Links.read(owner)
				if inheritedProblem then Design.label(parent, inheritedProblem) end
				for index, link in ipairs(inherited or {}) do
					if index > 20 then Design.label(parent, "Vyberte nadradený model na prehľad všetkých prepojení."); break end
					Design.label(parent, "Zdedené · " .. Links.describe(link, catalogue))
				end
			end
			ancestor = ancestor.Parent
		end
		for _, child in ipairs(target:GetChildren()) do
			if child:FindFirstChild(Links.ValueName) then
				Design.button(parent, "Prepojenia vnoreného objektu · " .. child.Name .. " →", guard(function() Selection:Set({ child }) end))
			end
		end
	end
	for groupIndex, key in ipairs(groupOrder) do
		if groupIndex > 100 then Design.label(parent, "Zúžte výber na zobrazenie ďalších prepojení."); break end
		local group = groups[key]
		local card = Design.section(parent)
		Design.label(card, Links.describe(group.link, catalogue), true)
		Design.label(card, (#group.owners == #current and "Na všetkých vybraných objektoch" or "Iba na niektorých objektoch") .. " · " .. #group.owners .. "/" .. #current)
		Design.button(card, "Odstrániť toto prepojenie…", guard(function() prepare("remove", key) end), "danger")
	end
	if #groupOrder == 0 then Design.label(parent, "Na vybraných objektoch nie sú priame prepojenia.") end
	if #current > 0 then Design.button(parent, "Odstrániť všetky priame prepojenia…", guard(function() prepare("clear") end), "danger") end
end
local function renderPlan(parent)
	local reviewed = plan
	Design.label(parent, "Náhľad zmeny", true)
	Design.label(parent, string.format("Objekty: %d · pridať: %d · odstrániť: %d", #reviewed.entries, reviewed.added, reviewed.removed))
	if reviewed.mode == "replace" then Design.label(parent, "NAHRADIŤ odstráni všetky pôvodné prepojenia na každom dotknutom objekte, vrátane iných staníc.") end
	if reviewed.malformed > 0 then Design.label(parent, "Pozor: nahradí sa aj neplatný obsah na " .. reviewed.malformed .. " objektoch. Pôvodný obsah môžete obnoviť cez Undo.") end
	for index, entry in ipairs(reviewed.entries) do
		if index > 50 then Design.label(parent, "Ďalšie objekty: " .. (#reviewed.entries - 50)); break end
		Design.label(parent, objectLabel(entry.target), true)
		if entry.setup then
			if entry.setup.name then Design.label(parent, "Názov: " .. entry.beforeName .. " → " .. entry.setup.name) end
			for name, value in pairs(entry.setup.attributes or {}) do Design.label(parent, name .. ": " .. tostring(entry.beforeAttributes[name].value or "—") .. " → " .. tostring(value ~= false and value or "odstrániť")) end
		end
		for index, link in ipairs(entry.oldLinks) do if index > 20 then Design.label(parent, "Ďalšie pôvodné prepojenia: " .. (#entry.oldLinks - 20)); break end; Design.label(parent, "Pred: " .. Links.describe(link, catalogue)) end
		for index, link in ipairs(entry.newLinks) do if index > 20 then Design.label(parent, "Ďalšie nové prepojenia: " .. (#entry.newLinks - 20)); break end; Design.label(parent, "Po: " .. Links.describe(link, catalogue)) end
		if #entry.newLinks == 0 and not entry.setup then Design.label(parent, "Po: bez priamych prepojení") end
	end
	local row = Design.row(parent)
	Design.rowButton(row, "Použiť zmenu", guard(function()
		if plan ~= reviewed then error("Náhľad už nie je aktuálny.") end
		Links.apply(reviewed); plan = nil; dirty = true
		notify("Prepojenia uložené v place. Ctrl/Cmd+Z vráti celú zmenu."); refreshSelection(); scan()
	end), 2, "accent")
	Design.rowButton(row, "Zrušiť", function() plan = nil; render() end, 2)
end
local function linkTab(parent)
	Design.label(parent, "1 · Ciele v JOP", true)
	if #staged > 0 then Design.label(parent, "Kliknutím na pripravený cieľ ho odoberiete z tejto úpravy.") end
	if #staged == 0 then Design.label(parent, "Kliknite na prvok v JOP. Ctrl vyberie viac prvkov. Alebo použite výber cieľa nižšie.") end
	for index, link in ipairs(staged) do
		local currentIndex = index
		Design.button(parent, Links.describe(link, catalogue) .. "   ×", guard(function() table.remove(staged, currentIndex); plan = nil; render() end))
	end
	Design.label(parent, "2 · Objekty v Studiu", true)
	local current = targets()
	Design.label(parent, #current == 0 and "Vyberte senzor, časti alebo model. Ctrl/Cmd pridáva objekty." or (#current .. " vybraných · " .. current[1].Name .. (#current > 1 and "…" or "")))
	local row = Design.row(parent)
	Design.rowButton(row, (mode == "append" and "● " or "") .. "Pridať", function() mode = "append"; render() end, 2, mode == "append" and "accent" or "raised")
	Design.rowButton(row, (mode == "replace" and "● " or "") .. "Nahradiť všetko", function() mode = "replace"; render() end, 2, mode == "replace" and "danger" or "raised")
	Design.label(parent, mode == "append" and "Zachová existujúce prepojenia. Rovnaké prepojenia nepridá dvakrát." or "Nahradí všetky prepojenia vrátane iných staníc. Najprv uvidíte náhľad.")
	Design.button(parent, "Skontrolovať a prepojiť…", guard(function() prepare(mode) end), "accent")
	Design.button(parent, "Zobraziť už prepojené objekty", guard(function()
		local wanted, found = {}, {}
		for _, link in ipairs(staged) do wanted[Links.pieceKey(link)] = true end
		assert(next(wanted), "Najprv vyberte cieľ.")
		local queue = { workspace }; local count = 0
		while #queue > 0 do
			if not active or (Run.RunState ~= Enum.RunState.Stopped) then return end
			local instance = table.remove(queue)
			local entries = Links.read(instance)
			for _, link in ipairs(entries or {}) do if wanted[Links.pieceKey(link)] then table.insert(found, instance); break end end
			for _, child in ipairs(instance:GetChildren()) do table.insert(queue, child) end
			count += 1; if count % 250 == 0 then task.wait() end
		end
		Selection:Set(found); notify("Nájdené objekty: " .. #found)
	end))
	Design.button(parent, "Ďalší neprepojený cieľ", guard(function()
		local linked = {}; for _, key in ipairs(scanResult and scanResult.linked or {}) do linked[key] = true end
		for _, piece in ipairs(manifest.pieces) do if not linked[Links.pieceKey(piece)] then setStage({ { stationId = piece.stationId, pieceId = piece.pieceId } }); return end end
		notify("Všetky načítané ciele majú prepojenie. Pre aktuálny výsledok spustite kontrolu.")
	end))
	Design.button(parent, "Pridať cieľ z inej stanice…", function() tab = "Ciele"; render() end)
end
local searchText = ""
local function targetTab(parent)
	Design.label(parent, "Pridať ďalší cieľ", true)
	Design.label(parent, "Vyhľadajte stanicu a prvok. Pridanie zachová už pripravené ciele aj z iných staníc. AH rolu alebo konkrétny priechod vyberajte v JOP.")
	local search = Design.field(parent, "Stanica alebo názov prvku", searchText)
	local results = Design.section(parent)
	local function update()
		Design.clear(results)
		local count = 0
		for _, piece in ipairs(manifest.pieces) do
			if string.find(string.lower(piece.stationId .. " " .. piece.label), string.lower(search.Text), 1, true) then
				count += 1
				if count > 60 then Design.label(results, "Spresnite vyhľadávanie pre ďalšie výsledky."); break end
				Design.button(results, piece.stationId .. " · " .. piece.label .. "   +", guard(function()
					local incoming = table.clone(staged); table.insert(incoming, { stationId = piece.stationId, pieceId = piece.pieceId }); tab = "Prepojiť"; setStage(incoming)
				end))
			end
		end
		if count == 0 then Design.label(results, "Žiadne výsledky. Načítajte plán alebo koľajisko v JOP.") end
	end
	search:GetPropertyChangedSignal("Text"):Connect(function() searchText = search.Text; update() end)
	update()
end
local connectionBusy = false
local function request(url, body, bearer)
	local response = Http:RequestAsync({ Url = url .. "/api/roblox/studio-link/plugin", Method = "POST", Headers = { ["Content-Type"] = "application/json", ["Authorization"] = bearer and ("Bearer " .. bearer) or "" }, Body = Http:JSONEncode(body) })
	local ok, decoded = pcall(Http.JSONDecode, Http, response.Body)
	if not response.Success then
		if bearer and response.StatusCode == 401 and bearer == token then token = nil; plan = nil end
		local problem = ok and decoded.error
		error(type(problem) == "string" and problem or ("API nie je dostupné · HTTP " .. response.StatusCode))
	end
	assert(ok and type(decoded) == "table", "API nevrátilo platnú odpoveď.")
	return decoded
end
local function settingsTab(parent)
	Design.label(parent, "Pripojenie k JOP", true)
	Design.label(parent, token and "Spárované. Platnosť najviac 4 hodiny. Zavretie nástroja pozastaví komunikáciu." or "V JOP otvorte Prepojovač → Pripojiť Roblox Studio. Skopírujte adresu API a jednorazový kód.")
	local address = Design.field(parent, "https://jop.example alebo http://localhost:3000", plugin:GetSetting("ApiOrigin") or "http://localhost:3000")
	local code = Design.field(parent, "Párovací kód z JOP", "")
	Design.button(parent, connectionBusy and "Pripájam…" or "Spárovať", guard(function()
		if connectionBusy then return end
		local origin = address.Text:match("^%s*(.-)%s*$"):gsub("/+$", "")
		assert(origin:match("^https://[^/]+$") or origin:match("^http://localhost:%d+$") or origin:match("^http://127%.0%.0%.1:%d+$"), "Použite HTTPS adresu API alebo lokálny vývojový server s portom.")
		connectionBusy = true
		local myGeneration = renderGeneration
		local pairingCode = code.Text:match("^%s*(.-)%s*$")
		task.spawn(function()
			local ok, result = pcall(request, origin, { action = "pair", code = pairingCode, placeId = tostring(game.PlaceId), universeId = tostring(game.GameId) })
			connectionBusy = false
			if not alive then return end
			if ok and Run.RunState == Enum.RunState.Stopped then
				token = result.token; api = origin; revision = -1; boundPlace = game.PlaceId; boundUniverse = game.GameId; plugin:SetSetting("ApiOrigin", origin)
				notify("Studio je pripojené. Teraz vyberte prvky v JOP."); tab = "Prepojiť"; render()
			elseif not ok then notify(result, true); if myGeneration == renderGeneration then render() end end
		end)
	end), "accent")
	if token then Design.button(parent, "Odpojiť Studio", function() token = nil; revision = -1; manifest = { pieces = {}, selection = {} }; catalogue = {}; staged = {}; plan = nil; render() end) end
	Design.label(parent, "Príprava vybraných objektov", true)
	Design.label(parent, "Existujúce prepojenia sa zachovajú. Každú úpravu najprv skontrolujete v náhľade a môžete ju vrátiť cez Undo.")
	local function setup(changes)
		plan = Links.setup(targets(), changes); render()
	end
	Design.label(parent, "Rola komponentu · JOPComponentType")
	for _, choice in ipairs({ { "Návestidlo", "signal" }, { "Samostatná návestná hlava", "signalHead" }, { "Výhybka", "switch" }, { "Motor výhybky", "switchMotor" }, { "Spätná väzba výhybky", "switchFeedback" }, { "Priecestie", "levelCrossing" }, { "Odstrániť explicitnú rolu", false } }) do
		Design.button(parent, choice[1] .. "…", guard(function() setup({ attributes = { JOPComponentType = choice[2] } }) end))
	end
	Design.label(parent, "Motor · JOPControlSlot")
	local slots = Design.row(parent)
	for _, slot in ipairs({ "main", "upper", "lower" }) do
		Design.rowButton(slots, slot, guard(function() setup({ attributes = { JOPControlSlot = slot } }) end), 3)
	end
	Design.label(parent, "Názov senzora · nemení polohu, tvar ani fyzikálne vlastnosti")
	for _, name in ipairs({ "Occupancy", "Straight", "Diagonal", "Lower", "Upper", "LowerStraight", "LowerDiagonal", "UpperStraight", "UpperDiagonal" }) do
		Design.button(parent, name .. "…", guard(function() setup({ name = name }) end))
	end
end
local function checkTab(parent)
	Design.button(parent, "Skontrolovať celé koľajisko", guard(function() scan() end), "accent")
	Design.label(parent, "Kontrola nemení objekty. Viac staníc alebo viac senzorov pre jeden prvok je povolených. Prvky bez fyzického vybavenia môžu zostať neprepojené.")
	if not scanResult then Design.label(parent, "Spustite kontrolu pre aktuálny prehľad."); return end
	Design.label(parent, string.format("Prepojené ciele: %d / %d · nálezy: %d", #scanResult.linked, #manifest.pieces, #scanResult.issues), true)
	if dirty then Design.label(parent, "Koľajisko sa zmenilo. Obnovte kontrolu.") end
	if scanResult.truncated then Design.label(parent, "Zobrazených je prvých 500 nálezov. Po oprave spustite kontrolu znova.") end
	for index, issue in ipairs(scanResult.issues) do
		if index > 100 then Design.label(parent, "Najprv vyriešte zobrazené nálezy a obnovte kontrolu."); break end
		Design.label(parent, issue.severity .. " · " .. issue.message)
		Design.button(parent, objectLabel(issue.target) .. " →", guard(function()
			assert(issue.target:IsDescendantOf(workspace), "Objekt už neexistuje."); Selection:Set({ issue.target }); tab = "Prepojenia"; render()
		end))
	end
end
render = function()
	if not alive then return end
	renderGeneration += 1
	Design.clear(body); Design.clear(tabs)
	body.Visible = not collapsed; tabs.Visible = not collapsed; footerContainer.Visible = not collapsed
	panel.Size = collapsed and UDim2.new(1, -32, 0, 40) or UDim2.new(1, -32, 1, -32)
	panel.UISizeConstraint.MinSize = collapsed and Vector2.new(220, 40) or Vector2.new(220, 180)
	collapse.Text = collapsed and "+" or "−"
	local tabNames = { "Prepojiť", "Prepojenia", "Kontrola", "Nastavenia" }
	for _, name in ipairs(tabNames) do
		local button = Design.button(tabs, name, function() plan = nil; tab = name; render() end, tab == name and "accent" or "raised")
		button.Size = UDim2.new(0.25, -3, 1, 0); button.TextSize = 12
	end
	if (Run.RunState ~= Enum.RunState.Stopped) then Design.label(body, "JOP Linker je dostupný iba v edit mode. Zastavte Play alebo simuláciu.", true); return end
	if plan then renderPlan(body)
	elseif tab == "Prepojiť" then linkTab(body)
	elseif tab == "Prepojenia" then inspect(body)
	elseif tab == "Kontrola" then checkTab(body)
	elseif tab == "Ciele" then targetTab(body)
	else settingsTab(body) end
end
refreshSelection = function()
	for _, connection in ipairs(selectedConnections) do connection:Disconnect() end
	selectedConnections = {}
	plan = nil
	local current = targets()
	for _, target in ipairs(current) do
		local function changed()
			markDirty(); plan = nil
			if selectedRefreshQueued then return end
			selectedRefreshQueued = true
			task.defer(function() selectedRefreshQueued = false; if alive then refreshSelection() end end)
		end
		table.insert(selectedConnections, target.AttributeChanged:Connect(changed)); table.insert(selectedConnections, target:GetPropertyChangedSignal("Name"):Connect(changed));
		table.insert(selectedConnections, target.ChildAdded:Connect(changed)); table.insert(selectedConnections, target.ChildRemoved:Connect(changed))
		for _, child in ipairs(target:GetChildren()) do
			if child.Name == Links.ValueName and child:IsA("StringValue") then table.insert(selectedConnections, child.Changed:Connect(changed)) end
		end
	end
	if active then highlight(current); render() end
end
scan = function()
	scanGeneration += 1; local generation = scanGeneration
	local startingSceneRevision = sceneRevision
	dirty = true; notify("Kontrolujem koľajisko…")
	task.spawn(function()
		local ok, result = pcall(Checker.scan, workspace, manifest, function() return not alive or not active or generation ~= scanGeneration or (Run.RunState ~= Enum.RunState.Stopped) end)
		if not alive or generation ~= scanGeneration then return end
		if not ok then notify(result, true); return end
		if result then scanResult = result; dirty = sceneRevision ~= startingSceneRevision; notify("Kontrola dokončená · nálezy: " .. #result.issues); render() end
	end)
end
setActive = function(enabled)
	active = enabled and Run.RunState == Enum.RunState.Stopped; gui.Enabled = active; toggle:SetActive(active)
	if active then refreshSelection() else adornments:ClearAllChildren(); scanGeneration += 1; plan = nil end
end
watch(toggle.Click, function() setActive(not active) end)
watch(Selection.SelectionChanged, function() if active then refreshSelection() end end)
watch(Run:GetPropertyChangedSignal("RunState"), function() if (Run.RunState ~= Enum.RunState.Stopped) then setActive(false) end end)
watch(History.OnUndo, function() dirty = true; if active then refreshSelection(); scan() end end)
watch(History.OnRedo, function() dirty = true; if active then refreshSelection(); scan() end end)
watch(workspace.DescendantAdded, function(instance) markDirty(); watchLinkValue(instance) end)
watch(workspace.DescendantRemoving, function(instance) markDirty(); if linkWatchers[instance] then linkWatchers[instance]:Disconnect(); linkWatchers[instance] = nil end end)
watch(plugin.Unloading, function()
	alive = false; active = false; token = nil; scanGeneration += 1
	for _, connection in ipairs(connections) do connection:Disconnect() end
	for _, connection in ipairs(selectedConnections) do connection:Disconnect() end
	for _, connection in pairs(linkWatchers) do connection:Disconnect() end
	gui:Destroy(); adornments:Destroy()
end)
-- One serialized polling loop, only while the edit-mode tool is open. Credentials
-- stay in memory and never enter the place, plugin settings, or runtime bridge.
task.spawn(function()
	while alive do
		if active and token and Run.RunState == Enum.RunState.Stopped and not polling then
			polling = true
			if game.PlaceId ~= boundPlace or game.GameId ~= boundUniverse then
				token = nil; plan = nil; notify("Place sa zmenilo. Spárujte správne koľajisko znova.", true); render(); polling = false
			else
			local currentToken, currentApi = token, api
			local report = { linked = scanResult and scanResult.linked or {}, selectedObjects = #targets(), issues = scanResult and #scanResult.issues or 0, dirty = dirty or scanResult == nil }
			local ok, result = pcall(request, currentApi, { action = "poll", revision = revision, report = report }, currentToken)
			polling = false
			if alive and currentToken == token and active and Run.RunState == Enum.RunState.Stopped then
				if ok then
					if result.manifest then
						manifest = result.manifest; catalogue = Links.catalogue(manifest); revision = result.revision
						setStage(manifest.selection); scan()
					end
				else notify("Prepojenie s JOP zlyhalo. Skontrolujte API alebo sa znova spárujte. " .. tostring(result), true) end
			end
			end
		end
		task.wait(2)
	end
end)
render()

-- Watch authored link values without subscribing to every geometric part.
task.spawn(function()
	local queue = { workspace }; local visited = 0
	while alive and #queue > 0 do
		local instance = table.remove(queue); watchLinkValue(instance)
		for _, child in ipairs(instance:GetChildren()) do table.insert(queue, child) end
		visited += 1; if visited % 250 == 0 then task.wait() end
	end
end)
