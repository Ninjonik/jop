-- Small native Roblox design system: one spacing scale, text hierarchy and
-- semantic palette. No runtime packages, remote artwork or experience UI copies.
local Design = {}
Design.colors = { surface = Color3.fromRGB(28, 33, 43), raised = Color3.fromRGB(39, 46, 60), field = Color3.fromRGB(20, 25, 34), text = Color3.fromRGB(239, 244, 251), muted = Color3.fromRGB(174, 190, 211), accent = Color3.fromRGB(48, 132, 218), danger = Color3.fromRGB(174, 61, 69), border = Color3.fromRGB(78, 99, 126) }
function Design.create(class, props, parent)
	local object = Instance.new(class)
	for name, value in pairs(props or {}) do object[name] = value end
	object.Parent = parent
	return object
end
function Design.round(object, radius)
	Design.create("UICorner", { CornerRadius = UDim.new(0, radius or 6) }, object)
end
function Design.padding(object, amount)
	Design.create("UIPadding", { PaddingTop = UDim.new(0, amount), PaddingBottom = UDim.new(0, amount), PaddingLeft = UDim.new(0, amount), PaddingRight = UDim.new(0, amount) }, object)
end
function Design.stack(parent, gap)
	return Design.create("UIListLayout", { Padding = UDim.new(0, gap or 8), SortOrder = Enum.SortOrder.LayoutOrder }, parent)
end
function Design.section(parent, title)
	local frame = Design.create("Frame", { BackgroundTransparency = 1, Size = UDim2.new(1, 0, 0, 0), AutomaticSize = Enum.AutomaticSize.Y }, parent)
	Design.stack(frame)
	if title then Design.label(frame, title, true) end
	return frame
end
function Design.label(parent, text, heading)
	return Design.create("TextLabel", { BackgroundTransparency = 1, Size = UDim2.new(1, 0, 0, 0), AutomaticSize = Enum.AutomaticSize.Y, Text = text, TextSize = heading and 15 or 13, Font = heading and Enum.Font.BuilderSansBold or Enum.Font.BuilderSans, TextColor3 = heading and Design.colors.text or Design.colors.muted, TextXAlignment = Enum.TextXAlignment.Left, TextYAlignment = Enum.TextYAlignment.Top, TextWrapped = true }, parent)
end
function Design.button(parent, text, callback, kind)
	local button = Design.create("TextButton", { AutoButtonColor = true, BackgroundColor3 = Design.colors[kind or "raised"], BorderSizePixel = 0, Size = UDim2.new(1, 0, 0, 34), Text = text, TextColor3 = Design.colors.text, TextSize = 13, TextWrapped = true, Font = Enum.Font.BuilderSansMedium, Selectable = true }, parent)
	Design.round(button); Design.padding(button, 4)
	button.MouseButton1Click:Connect(callback)
	return button
end
function Design.field(parent, placeholder, initial)
	local field = Design.create("TextBox", { BackgroundColor3 = Design.colors.field, BorderSizePixel = 0, Size = UDim2.new(1, 0, 0, 34), PlaceholderText = placeholder, PlaceholderColor3 = Design.colors.muted, Text = initial or "", TextColor3 = Design.colors.text, TextSize = 13, Font = Enum.Font.BuilderSans, ClearTextOnFocus = false, TextXAlignment = Enum.TextXAlignment.Left }, parent)
	Design.round(field); Design.padding(field, 8)
	return field
end
function Design.row(parent)
	local row = Design.create("Frame", { BackgroundTransparency = 1, Size = UDim2.new(1, 0, 0, 34) }, parent)
	Design.create("UIListLayout", { FillDirection = Enum.FillDirection.Horizontal, Padding = UDim.new(0, 6), SortOrder = Enum.SortOrder.LayoutOrder }, row)
	return row
end
function Design.rowButton(row, text, callback, count, kind)
	local button = Design.button(row, text, callback, kind)
	button.Size = UDim2.new(1 / count, -(6 * (count - 1) / count), 1, 0)
	return button
end
function Design.clear(parent)
	for _, child in ipairs(parent:GetChildren()) do if child:IsA("GuiObject") then child:Destroy() end end
end
return Design
