-- Runs Path of Building without its window (scripts/pob_headless.py starts it): each build XML in the list is
-- loaded, calculated and saved again by PoB itself, so the saved file carries PoB's own figures (its PlayerStat
-- lines). PoB stays a consultant (docs/build-maker.md, "Path of Building"): the figures are only compared with ours.
--
-- This follows Path of Building Community's src/HeadlessWrapper.lua (MIT): its SimpleGraphic stand-ins
-- (_SimpleGraphic.def.lua), Launch.lua, one OnInit and one OnFrame, then a build loaded with main:SetMode. The host
-- sets these globals first: POB_DEF_FILE (the stand-ins' file), POB_LIST (a file of "input<TAB>output" lines, paths
-- with forward slashes).

-- Main.lua reads the command line; the headless run has none.
arg = {}
dofile(POB_DEF_FILE)

-- The stand-ins' Inflate gives back nothing, so the timeless jewels' tables (zlib files) were empty and a Glorious
-- Vanity stopped the calculation (2026-12-10). This one uses zlib through LuaJIT's FFI: the zlib1.dll PoB ships on
-- Windows, the system's libz elsewhere. Its uncompress needs room for the whole result, so the room grows until it
-- fits.
do
	local ffi = require("ffi")
	ffi.cdef[[
		int uncompress(uint8_t *dest, unsigned long *destLen, const uint8_t *source, unsigned long sourceLen);
	]]
	-- Linux without zlib's development package has only libz.so.1 (ffi.load("z") looks for libz.so); macOS finds
	-- libz.dylib by "z".
	local zlibNames = ffi.os == "Windows" and { "./zlib1.dll" } or { "z", "libz.so.1" }
	local zlib
	for _, name in ipairs(zlibNames) do
		local loaded, library = pcall(ffi.load, name)
		if loaded then
			zlib = library
			break
		end
	end
	if not zlib then
		error("zlib not found (tried " .. table.concat(zlibNames, ", ") .. ")")
	end
	local Z_OK, Z_BUF_ERROR = 0, -5
	function Inflate(data)
		if not data or #data == 0 then
			return ""
		end
		local room = #data * 8
		while room <= 2 ^ 31 do
			local buffer = ffi.new("uint8_t[?]", room)
			local length = ffi.new("unsigned long[1]", room)
			local result = zlib.uncompress(buffer, length, data, #data)
			if result == Z_OK then
				return ffi.string(buffer, length[0])
			elseif result ~= Z_BUF_ERROR then
				return nil, "zlib error " .. result
			end
			room = room * 4
		end
		return nil, "too large"
	end
end

function GetVirtualScreenSize()
	return 1920, 1080
end

__callbackTable__ = { }

function runCallback(name, ...)
	if __callbackTable__[name] then
		return __callbackTable__[name](...)
	elseif __mainObject__ and __mainObject__[name] then
		return __mainObject__[name](__mainObject__, ...)
	end
end

-- PoB asks for lcurl only to download updates and builds; the headless run doesn't.
local requireModule = require
function require(name)
	if name == "lcurl.safe" then
		return
	end
	return requireModule(name)
end

dofile("Launch.lua")
runCallback("OnInit")
runCallback("OnFrame")
if __mainObject__.promptMsg then
	error("Path of Building didn't start: " .. tostring(__mainObject__.promptMsg))
end

local function readFile(path)
	local file = assert(io.open(path, "rb"))
	local text = file:read("*a")
	file:close()
	return text
end

local function writeFile(path, text)
	local file = assert(io.open(path, "wb"))
	file:write(text)
	file:close()
end

-- Every number of PoB's main output (its "Calcs" figures: average hit, speed, crit chance, each damage type's
-- range...), beside the saved build, for finding where a difference with ours begins (scripts/self_test_builds.mjs).
function numbersAsJson(output)
	local names = { }
	for name, value in pairs(output) do
		if type(value) == "number" and value == value and value ~= math.huge and value ~= -math.huge then
			names[#names + 1] = name
		end
	end
	table.sort(names)
	local parts = { }
	for _, name in ipairs(names) do
		parts[#parts + 1] = string.format("%q:%.10g", name, output[name])
	end
	return "{" .. table.concat(parts, ",") .. "}"
end

-- The main skill's increased and more damage for each damage type, as PoB sums its modifiers for a hit (its skill
-- configuration), added to the output as "Inc:Cold", "More:Cold": the stages ours shows.
local DAMAGE_TYPES = { "Physical", "Lightning", "Cold", "Fire", "Chaos" }
local ELEMENTAL = { Lightning = true, Cold = true, Fire = true }
function withDamageSums(build, output)
	local sums = { }
	for name, value in pairs(output) do
		sums[name] = value
	end
	-- An attack's figures per hand (its damage ranges, hit chance) are in output.MainHand and output.OffHand, kept as
	-- "MainHand:PhysicalMin"; a minion's are in output.Minion, "Minion:AverageHit".
	for _, hand in ipairs({ "MainHand", "OffHand", "Minion" }) do
		if type(output[hand]) == "table" then
			for name, value in pairs(output[hand]) do
				if type(value) == "number" then
					sums[hand .. ":" .. name] = value
				end
			end
		end
	end
	local env = build.calcsTab.mainEnv
	local skill = env and env.player and env.player.mainSkill
	if not skill or not skill.skillModList then
		return sums
	end
	local cfg = copyTable(skill.skillCfg or { }, true)
	cfg.flags = bit.bor(cfg.flags or 0, ModFlag.Hit)
	for _, damageType in ipairs(DAMAGE_TYPES) do
		local names = { "Damage", damageType .. "Damage" }
		if ELEMENTAL[damageType] then
			names[#names + 1] = "ElementalDamage"
		end
		sums["Inc:" .. damageType] = skill.skillModList:Sum("INC", cfg, unpack(names))
		sums["More:" .. damageType] = skill.skillModList:More(cfg, unpack(names))
	end
	return sums
end

-- Each increased and more damage modifier PoB counts for the main skill's hit, per damage type it deals, with its
-- source ("Tree:12345", "Item:7:Ledger Ring", "Skill:SupportHypothermia"): where a stage of ours differs, the line that
-- makes the difference.
function damageModifierList(build)
	local env = build.calcsTab.mainEnv
	local skill = env and env.player and env.player.mainSkill
	if not skill or not skill.skillModList then
		return ""
	end
	local output = build.calcsTab.mainOutput
	local cfg = copyTable(skill.skillCfg or { }, true)
	cfg.flags = bit.bor(cfg.flags or 0, ModFlag.Hit)
	local lines = { }
	-- An attack keeps its damage ranges per hand (output.MainHand); a spell at the top of the output.
	local ranges = output.MainHand or output
	for _, damageType in ipairs(DAMAGE_TYPES) do
		if (ranges[damageType .. "MaxBase"] or output[damageType .. "MaxBase"] or 0) > 0 then
			local names = { "Damage", damageType .. "Damage" }
			if ELEMENTAL[damageType] then
				names[#names + 1] = "ElementalDamage"
			end
			for _, kind in ipairs({ "INC", "MORE" }) do
				for _, entry in ipairs(skill.skillModList:Tabulate(kind, cfg, unpack(names))) do
					lines[#lines + 1] = damageType .. "\t" .. kind .. "\t" .. tostring(entry.value) .. "\t" .. tostring(entry.mod.name)
						.. "\t" .. tostring(entry.mod.source)
				end
			end
		end
	end
	-- The hit's other stages: its critical hits, the resistance it goes through and the speed it is used at.
	for _, stat in ipairs({ "CritMultiplier", "CritChance", "Speed", "ElementalPenetration", "FirePenetration", "ColdPenetration", "LightningPenetration", "ChaosPenetration" }) do
		for _, kind in ipairs({ "BASE", "INC", "MORE" }) do
			for _, entry in ipairs(skill.skillModList:Tabulate(kind, cfg, stat)) do
				lines[#lines + 1] = stat .. "\t" .. kind .. "\t" .. tostring(entry.value) .. "\t" .. tostring(entry.mod.name)
					.. "\t" .. tostring(entry.mod.source)
			end
		end
	end
	-- Damage gained as extra, by the type it is gained from and the type it becomes.
	for _, from in ipairs({ "", "NonChaos", "Elemental", unpack(DAMAGE_TYPES) }) do
		for _, to in ipairs(DAMAGE_TYPES) do
			local stat = from .. "DamageGainAs" .. to
			for _, entry in ipairs(skill.skillModList:Tabulate("BASE", cfg, stat)) do
				lines[#lines + 1] = stat .. "\tBASE\t" .. tostring(entry.value) .. "\t" .. tostring(entry.mod.name)
					.. "\t" .. tostring(entry.mod.source)
			end
		end
	end
	-- The defences' modifiers on the character: base, increased and more evasion, armour and energy shield.
	local modDB = env.player.modDB
	for _, stat in ipairs({ "Evasion", "Armour", "EnergyShield", "Defences", "ArmourAndEvasion", "EvasionAndEnergyShield", "ArmourAndEnergyShield", "BlockChance", "SpellBlockChance", "BlockChanceMax", "SpellSuppressionChance", "ChaosResist", "ElementalResist",
		"FireResist", "ColdResist", "LightningResist", "Life", "Mana", "Spirit", "Str", "Dex", "Int" }) do
		for _, kind in ipairs({ "BASE", "INC", "MORE" }) do
			for _, entry in ipairs(modDB:Tabulate(kind, nil, stat)) do
				lines[#lines + 1] = stat .. "\t" .. kind .. "\t" .. tostring(entry.value) .. "\t" .. tostring(entry.mod.name)
					.. "\t" .. tostring(entry.mod.source)
			end
		end
	end
	-- What raises the damage the enemy takes, and its resistances.
	for _, stat in ipairs({ "DamageTaken", "PhysicalDamageTaken", "ElementalDamageTaken", "Armour", "ElementalResist", "FireResist" }) do
		for _, kind in ipairs({ "BASE", "INC", "MORE" }) do
			for _, entry in ipairs(env.enemy.modDB:Tabulate(kind, nil, stat)) do
				lines[#lines + 1] = "Enemy" .. stat .. "\t" .. kind .. "\t" .. tostring(entry.value) .. "\t" .. tostring(entry.mod.name)
					.. "\t" .. tostring(entry.mod.source)
			end
		end
	end
	return table.concat(lines, "\n") .. "\n"
end

-- PoB's own step-by-step account of the main skill's hit for each damage type (its Calcs tab: base damage, the
-- increased and more multipliers, conversion, "gained as extra"), for the main hand of an attack or the skill itself.
-- Built with the Calcs tab's environment (calcsEnv), which keeps these breakdowns; the colour codes are taken out.
local BREAKDOWN_KEYS = { "Physical", "Lightning", "Cold", "Fire", "Chaos", "CritChance", "CritMultiplier", "Speed",
	"HitChance", "AverageHit", "AverageDamage", "TotalDPS" }
local function breakdownLines(entry, lines, indent)
	if type(entry) == "string" then
		lines[#lines + 1] = indent .. entry:gsub("%^%d", ""):gsub("%^x%x%x%x%x%x%x", "")
	elseif type(entry) == "table" then
		for _, item in ipairs(entry) do
			breakdownLines(item, lines, indent)
		end
	end
end
function damageBreakdown(build)
	local ok = pcall(function() build.calcsTab:BuildOutput() end)
	local env = ok and build.calcsTab.calcsEnv
	local breakdown = env and env.player and env.player.breakdown
	if not breakdown then
		return ""
	end
	local lines = { }
	for _, place in ipairs({ { "MainHand", breakdown.MainHand }, { "Skill", breakdown } }) do
		local source = place[2]
		if type(source) == "table" then
			for _, key in ipairs(BREAKDOWN_KEYS) do
				if type(source[key]) == "table" and #source[key] > 0 then
					lines[#lines + 1] = "== " .. place[1] .. " " .. key
					breakdownLines(source[key], lines, "  ")
				end
			end
		end
	end
	return table.concat(lines, "\n") .. "\n"
end

-- PoB catches an error in its calculation and shows it as a prompt (promptMsg), which then holds every later frame:
-- the message is taken and the prompt cleared, so the next build is calculated.
local function takePrompt()
	local message = __mainObject__.promptMsg
	__mainObject__.promptMsg = nil
	return message
end

-- One build: loaded, calculated (one frame), saved with PoB's figures. An error is written beside the output.
local function calculate(inputPath, outputPath)
	local xml = readFile(inputPath)
	__mainObject__.main:SetMode("BUILD", false, "self test", xml)
	runCallback("OnFrame")
	local message = takePrompt()
	local build = __mainObject__.main.modes["BUILD"]
	if message or not build.calcsTab.mainEnv then
		error(tostring(message or "no calculation"))
	end
	writeFile(outputPath, build:SaveDB("self test"))
	writeFile(outputPath .. ".output.json", numbersAsJson(withDamageSums(build, build.calcsTab.mainOutput)))
	writeFile(outputPath .. ".modifiers.log", damageModifierList(build))
	writeFile(outputPath .. ".breakdown.log", damageBreakdown(build))
end

for line in io.lines(POB_LIST) do
	local inputPath, outputPath = line:match("^([^\t]+)\t([^\t]+)$")
	if inputPath then
		local ok, message = pcall(calculate, inputPath, outputPath)
		if not ok then
			takePrompt()
			writeFile(outputPath .. ".error.log", tostring(message))
		end
	end
end
