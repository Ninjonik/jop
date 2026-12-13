-- Server authority for signal aspects. Continuous blinking is rendered by
-- StarterPlayerScripts/JopSignalVisualController.client.lua on each client.

local SignalController = {}

local OPEN_TRANSPARENCY = 0.05
local CLOSED_TRANSPARENCY = 0.97
local CONTROLLED_LAMPS = { "z1", "z", "c", "b", "z2", "r3", "r4", "r5", "r6", "r8", "r10" }

local RESOLVED_ASPECTS = {
	danger = { c = "on" }, caution = { z1 = "on" }, proceed = { z = "on" }, shunt = { b = "on" },
	callOn = { c = "on", b = "blinkSlow" },
	proceed40Caution = { z1 = "on", z2 = "on", r4 = "on" },
	proceed40Proceed = { z = "on", z2 = "on", r4 = "on" },
	proceed40Expect40 = { z1 = "blinkSlow", z2 = "on", r4 = "on" },
	proceed40Expect60 = { z1 = "blinkFast", z2 = "on", r4 = "on" },
	proceed40Expect80 = { z = "blinkSlow", z2 = "on", r4 = "on" },
	proceed40Expect100 = { z = "blinkFast", z2 = "on", r4 = "on" },
	proceed60 = { z = "on", r6 = "on" },
	proceed80 = { z = "on", r8 = "on" },
	proceed100 = { z = "on", r10 = "on" },
	expect30 = { z1 = "blinkSlow" }, expect40 = { z1 = "blinkSlow" }, expect50 = { z1 = "blinkSlow" },
	expect60 = { z1 = "blinkFast" }, expect80 = { z = "blinkSlow" }, expect100 = { z = "blinkFast" },
}

local function getOpenTransparency(family)
	if family == "entry" or family == "shunt" then return 0 end
	if family == "departure" then return 0.1 end
	return OPEN_TRANSPARENCY
end

local function getClosedTransparency(family)
	return family == "premain" and 0.99 or CLOSED_TRANSPARENCY
end

local function serializeLampModes(config)
	local modes = {}
	for _, lampName in ipairs(CONTROLLED_LAMPS) do
		table.insert(modes, lampName .. "=" .. (config[lampName] or "off"))
	end
	return table.concat(modes, ";")
end

function SignalController.Apply(instance, family, aspect)
	local config = RESOLVED_ASPECTS[aspect] or {}
	-- Current speed and the next signal's aspect are independent (ZSR Z1).
	local speed, suffix = string.match(aspect or "", "^proceed(%d+)(%a%w*)$")
	if speed and suffix then
		config = { z2 = "on", [string.format("r%d", tonumber(speed) / 10)] = "on" }
		local expectation = string.match(suffix, "^Expect(%d+)")
		if string.match(suffix, "^Caution") then config.z1 = "on"
		elseif string.match(suffix, "^Proceed") then config.z = "on"
		elseif expectation == "40" then config.z1 = "blinkSlow"
		elseif expectation == "60" then config.z1 = "blinkFast"
		elseif expectation == "80" then config.z = "blinkSlow"
		elseif expectation == "100" then config.z = "blinkFast" end
	elseif string.match(aspect or "", "Repeated$") then
		local ordinary = string.gsub(aspect, "Repeated$", "")
		config = table.clone(RESOLVED_ASPECTS[ordinary] or {})
	end
	if string.match(aspect or "", "Repeated$") then config.b = "on" end
	local openTransparency = getOpenTransparency(family)
	local closedTransparency = getClosedTransparency(family)

	-- The client owns all lamp presentation so a replicated aspect change can
	-- fade instead of snapping. These attributes remain the server-authoritative
	-- description of the requested aspect and blink modes.
	instance:SetAttribute("JOPResolvedSignalLampModes", serializeLampModes(config))
	instance:SetAttribute("JOPResolvedSignalOpenTransparency", openTransparency)
	instance:SetAttribute("JOPResolvedSignalClosedTransparency", closedTransparency)
end

return SignalController
