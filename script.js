import typeData from './type.js';
import comboData from './combo.js';
import abilityData from './ability.js';
import spriteNames from './sprites.js';

const TYPES = [
    'normal', 'fire', 'water', 'electric', 'grass', 'ice',
    'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug',
    'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'
];

const TYPE_COLORS = {
    normal: '#9fa19f', fire: '#e33b19', water: '#2980ef', electric: '#fac000',
    grass: '#3fa129', ice: '#73d9f3', fighting: '#930c0c', poison: '#9141cb',
    ground: '#915121', flying: '#81b9ef', psychic: '#ef4179', bug: '#91a119',
    rock: '#afa981', ghost: '#704170', dragon: '#5060e1', dark: '#624d4e',
    steel: '#60a1b8', fairy: '#ff8bff'
};

// Single-type silhouettes fade into a darker, cooler shade of their type color
const SHADE_DARKEN = 12;        // lightness drop, in HSL percentage points
const SHADE_HUE_SHIFT = 8;     // degrees the hue moves toward SHADE_TARGET_HUE
const SHADE_TARGET_HUE = 220;   // blue

const TEAM_SIZE = 6;
const RESULT_COUNT = 10;
const typeDataMap = typeData[0].type_data;

// The value of the checked radio button in a group (read from the page, since browsers may restore it on reload)
function checkedValue(name) {
    return document.querySelector(`input[name="${name}"]:checked`).value;
}

// Track type and ability selections per slot
const emptySlot = () => ({ types: [null, null], ability: 'nil' });
let slots = Array.from({ length: TEAM_SIZE }, emptySlot);
let tallyMap = {};
let lastMode = null;
let rankedScores = [];   // every combo from the last calculation, in ranked order
let resultPage = 0;      // which RESULT_COUNT-sized page of rankedScores is shown
let rankingSystem = checkedValue('system'); // 'standard' or 'alternate' (Teammate Finder scoring)
let scoringFocus = checkedValue('focus');   // 'defense', 'offense' or 'both'
let tallyOrder = checkedValue('order');     // 'standard' or 'sort'

// Slot types with duplicates and blanks removed (e.g. [null, 'fire'] -> ['fire'])
function slotTypes(slot) {
    return [...new Set(slot.types.filter(Boolean))];
}

function capitalize(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

// Darker, cooler variant of a hex color (hue nudged toward SHADE_TARGET_HUE along the shorter way round)
function coolerShade(hex) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    const lightness = (max + min) / 2;
    let hue = 0;
    let saturation = 0;
    if (delta) {
        saturation = delta / (1 - Math.abs(2 * lightness - 1));
        hue = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
        hue = (hue * 60 + 360) % 360;
    }
    const hueGap = ((SHADE_TARGET_HUE - hue + 540) % 360) - 180;
    hue += Math.sign(hueGap) * Math.min(Math.abs(hueGap), SHADE_HUE_SHIFT);
    return `hsl(${hue.toFixed(1)} ${(saturation * 100).toFixed(1)}% ${Math.max(0, lightness * 100 - SHADE_DARKEN).toFixed(1)}%)`;
}

// ---------- Sprites ----------

// Sprite for a type combo: img/pkmn/primary_secondary.png, then the reversed order, then unknown.png.
// sprites.js lists the files that exist, so no request is wasted on a missing one, and every sprite is
// downloaded and decoded in the background after the page loads so slots can swap instantly.
const SPRITE_DIR = 'img/pkmn';
const SPRITE_NAMES = new Set(spriteNames);
const UNKNOWN_SPRITE = `${SPRITE_DIR}/unknown.png`;
const PRELOAD_CONCURRENCY = 4;   // background downloads at once, leaving room for sprites a slot needs now
const sprites = new Map();       // path -> { image, ready, shown }

function spritePath(types) {
    const name = [types.join('_'), [...types].reverse().join('_')].find(candidate => SPRITE_NAMES.has(candidate));
    return name ? `${SPRITE_DIR}/${name}.png` : UNKNOWN_SPRITE;
}

// Download and decode a sprite once. `ready` resolves to the path to display: the sprite itself, unknown.png
// if it failed, or null if even that failed. `shown` holds the same answer once known, so a sprite that has
// already loaded is applied straight away. The Image is kept so the browser keeps the file in memory.
function loadSprite(path, priority = 'high') {
    if (!sprites.has(path)) {
        const image = new Image();
        image.crossOrigin = 'anonymous';   // CSS masks fetch in CORS mode; matching it lets the mask reuse this download
        image.fetchPriority = priority;
        image.src = path;
        const sprite = { image, shown: undefined };
        sprite.ready = image.decode()
            .then(() => path, () => (path === UNKNOWN_SPRITE ? null : loadSprite(UNKNOWN_SPRITE).ready))
            .then(shown => (sprite.shown = shown));
        sprites.set(path, sprite);
    }
    return sprites.get(path);
}

function preloadSprites() {
    const queue = [UNKNOWN_SPRITE, ...[...SPRITE_NAMES].map(name => `${SPRITE_DIR}/${name}.png`)];
    const worker = async () => {
        while (queue.length) await loadSprite(queue.shift(), 'low').ready;
    };
    for (let i = 0; i < PRELOAD_CONCURRENCY; i++) worker();
}

// Mask a slot's silhouette with its sprite. Until the sprite is ready the silhouette stays hidden,
// rather than showing as a solid square or in the previous Pokémon's shape.
function showSprite(stage, silhouette, path) {
    const apply = shown => {
        if (stage.dataset.sprite !== path) return;   // the slot changed while this sprite was loading
        if (shown) silhouette.style.setProperty('--sprite', `url('${shown}')`);
        stage.classList.toggle('loading', !shown);
    };
    const sprite = loadSprite(path);
    stage.dataset.sprite = path;
    if (sprite.shown !== undefined) {
        apply(sprite.shown);
    } else {
        stage.classList.add('loading');
        sprite.ready.then(apply);
    }
}

// Inner markup for a type pill or menu option: cropped type icon + name
function pillMarkup(type) {
    return `<span class="type-icon" style="background-image:url('img/type/${type}.png')"></span><span class="type-name">${type}</span>`;
}

function setTypeColors(element, type) {
    element.style.setProperty('--type-color', TYPE_COLORS[type]);
    element.style.setProperty('--type-shade', coolerShade(TYPE_COLORS[type]));
}

// ---------- Team slots ----------

function buildTeam() {
    const team = document.getElementById('team');
    for (let index = 0; index < TEAM_SIZE; index++) {
        const slot = document.createElement('div');
        slot.className = 'slot';
        slot.innerHTML = `
            <button class="clear-slot" aria-label="Clear slot ${index + 1}" hidden>
                <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6"/></svg>
            </button>
            <div class="stage">
                <div class="silhouette-outline"><div class="silhouette"></div></div>
            </div>
            <button class="type-pill" data-slot="${index}" data-which="0" aria-haspopup="listbox"></button>
            <button class="type-pill" data-slot="${index}" data-which="1" aria-haspopup="listbox"></button>
            <div class="abil-wrap"><select class="abil" aria-label="Ability for slot ${index + 1}"></select></div>
        `;
        const abilSelect = slot.querySelector('.abil');
        for (const abilityKey in abilityData) {
            const option = document.createElement('option');
            option.value = abilityKey;
            option.textContent = abilityKey === 'nil' ? '--' : abilityData[abilityKey].name;
            abilSelect.appendChild(option);
        }
        abilSelect.addEventListener('change', () => {
            slots[index].ability = abilSelect.value;
            onTeamChange();
        });
        slot.querySelectorAll('.type-pill').forEach(pill => {
            pill.addEventListener('click', event => {
                event.stopPropagation();
                openTypeMenu(pill);
            });
        });
        const clearButton = slot.querySelector('.clear-slot');
        clearButton.addEventListener('click', () => {
            const hadFocus = document.activeElement === clearButton;
            slots[index] = emptySlot();
            onTeamChange();
            // The X hides along with the slot's types, so hand focus to the slot's first type box
            if (hadFocus) slot.querySelector('.type-pill').focus();
        });
        team.appendChild(slot);
    }
    renderTeam();
}

function renderPill(pill, type) {
    pill.style.removeProperty('--type-color');
    pill.style.removeProperty('--type-shade');
    pill.classList.toggle('empty', !type);
    if (type) {
        setTypeColors(pill, type);
        pill.innerHTML = pillMarkup(type);
        pill.setAttribute('aria-label', `Type ${Number(pill.dataset.which) + 1}: ${capitalize(type)}`);
    } else {
        pill.innerHTML = '<span class="type-name">--</span>';
        pill.setAttribute('aria-label', `Type ${Number(pill.dataset.which) + 1}: none`);
    }
}

function renderTeam() {
    document.querySelectorAll('.slot').forEach((slotElement, index) => {
        const slot = slots[index];
        slotElement.querySelectorAll('.type-pill').forEach((pill, which) => renderPill(pill, slot.types[which]));
        slotElement.querySelector('.abil').value = slot.ability;

        const types = slotTypes(slot);
        const stage = slotElement.querySelector('.stage');
        const silhouette = slotElement.querySelector('.silhouette');
        slotElement.querySelector('.clear-slot').hidden = types.length === 0;
        stage.classList.toggle('empty', types.length === 0);
        if (types.length) {
            const [first, second = coolerShade(first)] = types.map(type => TYPE_COLORS[type]);
            silhouette.style.setProperty('--c1', first);
            silhouette.style.setProperty('--c2', second);
            showSprite(stage, silhouette, spritePath(types));
        } else {
            stage.dataset.sprite = '';
            stage.classList.remove('loading');
        }
    });
}

// ---------- Type picker menu ----------

const typeMenu = document.createElement('div');
typeMenu.className = 'type-menu';
typeMenu.setAttribute('role', 'listbox');
typeMenu.hidden = true;
typeMenu.innerHTML = '<button class="type-option none" data-type="">-- None --</button>' +
    TYPES.map(type => `<button class="type-option" data-type="${type}" aria-label="${capitalize(type)}">${pillMarkup(type)}</button>`).join('');
typeMenu.querySelectorAll('.type-option[data-type]:not(.none)').forEach(option => setTypeColors(option, option.dataset.type));
document.body.appendChild(typeMenu);
let activePill = null;

function openTypeMenu(pill) {
    if (activePill === pill) {
        closeTypeMenu();
        return;
    }
    activePill = pill;
    const slot = slots[pill.dataset.slot];
    typeMenu.querySelectorAll('.type-option').forEach(option => {
        option.classList.toggle('selected', (option.dataset.type || null) === slot.types[pill.dataset.which]);
    });
    typeMenu.hidden = false;
    positionTypeMenu();
    (typeMenu.querySelector('.selected') || typeMenu.querySelector('.type-option')).focus();
}

// Center the menu under the active pill, kept inside the viewport
function positionTypeMenu() {
    const pillRect = activePill.getBoundingClientRect();
    const menuWidth = typeMenu.offsetWidth;
    const left = Math.min(Math.max(8, pillRect.left + pillRect.width / 2 - menuWidth / 2), document.documentElement.clientWidth - menuWidth - 8);
    typeMenu.style.left = `${left + window.scrollX}px`;
    typeMenu.style.top = `${pillRect.bottom + window.scrollY + 6}px`;
}

function closeTypeMenu() {
    typeMenu.hidden = true;
    if (activePill) activePill.focus();
    activePill = null;
}

typeMenu.addEventListener('click', event => {
    const option = event.target.closest('.type-option');
    if (!option || !activePill) return;
    const slot = slots[activePill.dataset.slot];
    const which = Number(activePill.dataset.which);
    const type = option.dataset.type || null;
    // Picking the type already in the other box is the same as picking "None"
    slot.types[which] = type === slot.types[1 - which] ? null : type;
    // A lone secondary type moves up into the primary box
    if (!slot.types[0]) {
        slot.types = [slot.types[1], null];
    }
    closeTypeMenu();
    onTeamChange();
});
document.addEventListener('click', event => {
    if (activePill && !typeMenu.contains(event.target)) closeTypeMenu();
});
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && activePill) closeTypeMenu();
});
window.addEventListener('resize', () => { if (activePill) positionTypeMenu(); });

// ---------- Reset / random ----------

function resetSelections() {
    slots = Array.from({ length: TEAM_SIZE }, emptySlot);
    lastMode = null;
    rankedScores = [];
    resultPage = 0;
    onTeamChange();
}

function randomSelections() {
    slots = slots.map(() => {
        const combo = comboData[Math.floor(Math.random() * comboData.length)];
        return { types: [combo.pokemon_type[0], combo.pokemon_type[1] || null], ability: 'nil' };
    });
    onTeamChange();
}

document.getElementById('reset').addEventListener('click', resetSelections);
document.getElementById('random').addEventListener('click', randomSelections);

// ---------- Tallies ----------

function buildTallies() {
    const grid = document.getElementById('tallies');
    grid.innerHTML = TYPES.map(type => `
        <div class="tally" data-type="${type}">
            <img src="img/type/${type}.png" alt="${capitalize(type)}">
            <p class="tally-value">0</p>
        </div>`).join('');
}

// Weighted value of a single tally. Each step up from 0 is worth half the one before it and each step down
// costs double, with no cap either way, so the Teammate Finder fixes a team's weakest types first:
//   ... -3 -> -2 is 8, -2 -> -1 is 4, -1 -> 0 is 2 | 0 -> 1 is 1, 1 -> 2 is 1/2, 2 -> 3 is 1/4, 3 -> 4 is 1/8 ...
// A part point (e.g. 1.5, from abilities or the Both average) earns that fraction of its step.
function weightTally(tallyValue) {
    const steps = Math.floor(Math.abs(tallyValue));   // whole steps away from 0
    const part = Math.abs(tallyValue) - steps;        // fraction of the next step
    if (tallyValue >= 0) {
        // 1 + 1/2 + ... + 1/2^(steps-1), plus part of the next step (worth 1/2^steps)
        return 2 - 2 ** (1 - steps) + part * 2 ** -steps;
    }
    // 2 + 4 + ... + 2^steps, plus part of the next step (worth 2^(steps+1))
    return -(2 ** (steps + 1) - 2 + part * 2 ** (steps + 1));
}

// Immunities, resistances and weaknesses for a list of types (plus optional ability modifiers)
function getMatchups(pokemon_type, abilityModifiers = {}) {
    let immune2 = new Set();
    let resist2 = new Set();
    let weak2 = new Set();
    let resist4 = new Set();
    let weak4 = new Set();
    // Apply type effects from abilities and type
    if (abilityModifiers.weak2) {
        abilityModifiers.weak2.forEach(type => weak2.add(type));
    }
    if (abilityModifiers.resist2) {
        abilityModifiers.resist2.forEach(type => resist2.add(type));
    }
    pokemon_type.forEach(type => {
        const typeInfo = typeDataMap[type];
        if (typeInfo.immune2) {
            typeInfo.immune2.forEach(t => immune2.add(t));
        }
        if (typeInfo.resists) {
            typeInfo.resists.forEach(t => resist2.has(t) ? resist4.add(t) : resist2.add(t));
        }
        if (typeInfo.weak2) {
            typeInfo.weak2.forEach(t => weak2.has(t) ? weak4.add(t) : weak2.add(t));
        }
    });
    // Override any types with ability immunities
    if (abilityModifiers.immune2) {
        abilityModifiers.immune2.forEach(type => immune2.add(type));
    }
    // Remove resist2/weak2 that are now counted in resist4/weak4
    resist4.forEach(t => resist2.delete(t));
    weak4.forEach(t => weak2.delete(t));
    // Remove weak/resist types that are also in immune2
    immune2.forEach(t => weak4.delete(t));
    immune2.forEach(t => weak2.delete(t));
    immune2.forEach(t => resist2.delete(t));
    immune2.forEach(t => resist4.delete(t));
    // Remove types that are in both resist2 and weak2
    resist2.forEach(t => {
        if (weak2.has(t)) {
            resist2.delete(t);
            weak2.delete(t);
        }
    });
    // Determine neutral types (those that are not in any other set)
    let neutral = new Set(TYPES.filter(type =>
        !immune2.has(type) && !resist2.has(type) && !resist4.has(type) && !weak2.has(type) && !weak4.has(type)
    ));
    return { immune2, resist2, weak2, resist4, weak4, neutral };
}

const zeroTally = () => Object.fromEntries(TYPES.map(type => [type, 0]));

// Defense: points one Pokémon earns against each attacking type (resisting or ignoring it is good, being weak to it is bad)
function defenseTally(pokemon_type, ability = 'nil') {
    const tally = zeroTally();
    const abilityModifiers = abilityData[ability]?.modifiers || {};
    const abilityFlags = abilityData[ability]?.flags || '';
    const { immune2, resist2, weak2, resist4, weak4, neutral } = getMatchups(pokemon_type, abilityModifiers);
    immune2.forEach(t => tally[t] += 2);
    resist4.forEach(t => tally[t] += 2);
    if (abilityFlags.includes('wg')) {
        resist2.forEach(t => tally[t] += 2);
        neutral.forEach(t => tally[t] += 2);
    } else {
        resist2.forEach(t => tally[t] += 1);
    }
    if (abilityFlags.includes('df')) {
        // Filter-like abilities soften super effective hits
        weak2.forEach(t => tally[t] -= 0.5);
        weak4.forEach(t => tally[t] -= 1.5);
    } else if (abilityFlags.includes('wg')) {
        // Wonder Guard: everything that isn't super effective is blocked
        weak2.forEach(t => tally[t] -= 2);
        weak4.forEach(t => tally[t] -= 2);
    } else {
        weak2.forEach(t => tally[t] -= 1);
        weak4.forEach(t => tally[t] -= 2);
    }
    return tally;
}

// Damage multiplier of one attacking type against one defending type: 0, 0.5, 1 or 2
function attackMultiplier(attackType, defendType) {
    const { immune2, resists, weak2 } = typeDataMap[defendType];
    if (immune2.includes(attackType)) return 0;
    if (weak2.includes(attackType)) return 2;
    if (resists.includes(attackType)) return 0.5;
    return 1;
}

// Offense mirrors defense: super effective +1, neutral 0, resisted -1, no effect -2
// (4x and 0.25x only happen against two-type combos in the Alternate ranking)
const OFFENSE_POINTS = new Map([[4, 2], [2, 1], [1, 0], [0.5, -1], [0.25, -2], [0, -2]]);

// Offense: points one Pokémon earns against each defending type, using whichever of its types hits hardest.
// Abilities are ignored here, since all of the current ones only change what a Pokémon takes.
function offenseTally(pokemon_type) {
    return Object.fromEntries(TYPES.map(target => {
        const bestMultiplier = Math.max(...pokemon_type.map(type => attackMultiplier(type, target)));
        return [target, OFFENSE_POINTS.get(bestMultiplier)];
    }));
}

// One Pokémon's points for the chosen scoring focus; Both averages the defense and offense points
function slotTally(pokemon_type, ability) {
    if (scoringFocus === 'defense') return defenseTally(pokemon_type, ability);
    if (scoringFocus === 'offense') return offenseTally(pokemon_type);
    const defense = defenseTally(pokemon_type, ability);
    const offense = offenseTally(pokemon_type);
    return Object.fromEntries(TYPES.map(type => [type, (defense[type] + offense[type]) / 2]));
}

// Scores can land on quarters or finer (abilities, the Both average), so show at most two decimals
function formatScore(value) {
    return String(Math.round(value * 100) / 100);
}

// Updated tallies based on current selections and abilities
function updateTallies() {
    tallyMap = zeroTally();
    slots.forEach(slot => {
        const pokemon_type = slotTypes(slot);
        if (!pokemon_type.length) return;
        const tally = slotTally(pokemon_type, slot.ability);
        TYPES.forEach(type => tallyMap[type] += tally[type]);
    });
    renderTallies();
}

// Fill in the tally boxes, in chart order or from highest to lowest score (ties keep chart order)
function renderTallies() {
    const grid = document.getElementById('tallies');
    const order = tallyOrder === 'sort' ? [...TYPES].sort((a, b) => tallyMap[b] - tallyMap[a]) : TYPES;
    order.forEach(type => {
        const tally = grid.querySelector(`.tally[data-type="${type}"]`);
        const valueElement = tally.querySelector('.tally-value');
        valueElement.textContent = formatScore(tallyMap[type]);
        valueElement.className = `tally-value ${tallyClass(tallyMap[type])}`;
        grid.appendChild(tally);   // re-appending in order moves each box into place
    });
}

function tallyClass(tallyValue) {
    if (tallyValue >= 3) return 'pos-3';
    if (tallyValue >= 1.5) return 'pos-2';
    if (tallyValue > 0) return 'pos-1';
    if (tallyValue <= -3) return 'neg-3';
    if (tallyValue <= -1.5) return 'neg-2';
    if (tallyValue < 0) return 'neg-1';
    return '';
}

// ---------- Ideal teammate calculation ----------

// Standard scores the team against each of the 18 types (the tallies above). Alternate scores it against
// each of the 171 type combos instead, then weights and adds up those 171 matchups the same way.

// Combined damage multiplier of one attacking type against a one- or two-type defender: 0, 0.25, 0.5, 1, 2 or 4
function comboMultiplier(attackType, defendTypes) {
    return defendTypes.reduce((multiplier, type) => multiplier * attackMultiplier(attackType, type), 1);
}

// Alternate: points one Pokémon earns against every type combo, in comboData order.
// Defense adds up how each of the combo's types hits this Pokémon (Fire vs Grass/Fire: +1 +1 = +2).
// Offense uses whichever of this Pokémon's types hits the combo's full typing hardest, since a move is only one
// type: Rock/Fighting vs Steel is +1 (Fighting), Normal/Rock vs Steel is -1, Fire/Flying vs Grass/Bug is +2 (4x).
// Both averages the two. These never change for a given typing, so each is worked out once.
const comboTallyCache = new Map();

function comboTally(pokemon_type, ability = 'nil') {
    const key = `${scoringFocus}|${pokemon_type.join('_')}|${ability}`;
    if (!comboTallyCache.has(key)) {
        const defense = defenseTally(pokemon_type, ability);
        comboTallyCache.set(key, comboData.map(({ pokemon_type: opponent }) => {
            const defensePoints = opponent.reduce((sum, type) => sum + defense[type], 0);
            const bestMultiplier = Math.max(...pokemon_type.map(type => comboMultiplier(type, opponent)));
            const offensePoints = OFFENSE_POINTS.get(bestMultiplier);
            if (scoringFocus === 'defense') return defensePoints;
            if (scoringFocus === 'offense') return offensePoints;
            return (defensePoints + offensePoints) / 2;
        }));
    }
    return comboTallyCache.get(key);
}

// The team's points in each matchup the Teammate Finder scores: one per type (Standard) or per combo (Alternate)
function teamMatchups() {
    if (rankingSystem === 'standard') return TYPES.map(type => tallyMap[type]);
    const totals = comboData.map(() => 0);
    slots.forEach(slot => {
        const pokemon_type = slotTypes(slot);
        if (!pokemon_type.length) return;
        comboTally(pokemon_type, slot.ability).forEach((points, index) => totals[index] += points);
    });
    return totals;
}

// A possible teammate's points in the same matchups (teammates are scored without an ability)
function candidateMatchups(pokemon_type) {
    if (rankingSystem === 'standard') {
        const tally = slotTally(pokemon_type);
        return TYPES.map(type => tally[type]);
    }
    return comboTally(pokemon_type);
}

// Total and weighted scores on the Teammate Finder card, from the same matchups the ranking uses
function updateTeamScores() {
    const matchups = teamMatchups();
    const totalScore = matchups.reduce((sum, points) => sum + points, 0);
    const weightedScore = matchups.reduce((sum, points) => sum + weightTally(points), 0);
    document.getElementById('total-score').textContent = `Total score: ${formatScore(totalScore)}`;
    document.getElementById('weighted-score').textContent = `Weighted score: ${formatScore(weightedScore)}`;
}

// Score every type combo as a hypothetical next teammate, ranked best first (worst first in reverse mode)
function calculateCombinations(mode) {
    if (mode !== lastMode) resultPage = 0;
    lastMode = mode;
    const excludeUsedTypes = mode === 'exclusion';
    const reverseTypes = mode === 'reverse';
    const scores = [];
    const team = teamMatchups();
    let usedTypes = new Set();
    if (excludeUsedTypes) {
        slots.forEach(slot => slotTypes(slot).forEach(type => usedTypes.add(type)));
    }
    comboData.forEach(combo => {
        const { pokemon_type, combo_id } = combo;
        if (excludeUsedTypes && pokemon_type.some(type => usedTypes.has(type))) {
            return;  // Skip this combo as it uses a type already in use
        }
        // Theoretical weighted score with this combo added to the team (same focus and ranking system as the card)
        const candidate = candidateMatchups(pokemon_type);
        const weightedScore = team.reduce((sum, points, index) => sum + weightTally(points + candidate[index]), 0);
        scores.push({ combo_id, pokemon_type, weightedScore });
    });
    // Sort scores from largest to smallest (smallest to largest in reverse mode)
    scores.sort((a, b) => reverseTypes ? a.weightedScore - b.weightedScore : b.weightedScore - a.weightedScore);
    rankedScores = scores;
    renderResults();
}

// Show one page of RESULT_COUNT ranked combos
function renderResults() {
    const pageCount = Math.max(1, Math.ceil(rankedScores.length / RESULT_COUNT));
    resultPage = Math.min(resultPage, pageCount - 1);
    const start = resultPage * RESULT_COUNT;
    const shownScores = rankedScores.slice(start, start + RESULT_COUNT);
    document.querySelectorAll('.calc').forEach(button => {
        button.classList.toggle('active', button.dataset.mode === lastMode);
    });
    document.getElementById('results-hint').hidden = lastMode !== null;
    document.getElementById('results').innerHTML = shownScores.map((score, index) => `
        <div class="result">
            ${score.pokemon_type.map(type => `<img src="img/type/${type}.png" alt="${capitalize(type)}">`).join('')}
            <p class="result-score"><span class="result-rank">#${start + index + 1}</span>${formatScore(score.weightedScore)}</p>
        </div>`).join('');
    document.getElementById('results-pager').hidden = lastMode === null;
    document.getElementById('page-range').textContent = shownScores.length
        ? `${start + 1}–${start + shownScores.length} of ${rankedScores.length}`
        : 'No combos';
    document.getElementById('page-prev').disabled = resultPage === 0;
    document.getElementById('page-next').disabled = resultPage >= pageCount - 1;
}

document.querySelectorAll('.calc').forEach(button => {
    button.addEventListener('click', () => calculateCombinations(button.dataset.mode));
});
document.getElementById('page-prev').addEventListener('click', () => {
    resultPage--;
    renderResults();
});
document.getElementById('page-next').addEventListener('click', () => {
    resultPage++;
    renderResults();
});

// Re-score the team, re-running the last calculation if one was chosen
function updateScores() {
    updateTallies();
    updateTeamScores();
    if (lastMode) {
        calculateCombinations(lastMode);
    } else {
        renderResults();
    }
}

// Re-render everything whenever the team changes
function onTeamChange() {
    renderTeam();
    updateScores();
}

document.querySelectorAll('input[name="system"]').forEach(input => {
    input.addEventListener('change', () => {
        rankingSystem = input.value;
        updateScores();
    });
});
document.querySelectorAll('input[name="focus"]').forEach(input => {
    input.addEventListener('change', () => {
        scoringFocus = input.value;
        updateScores();
    });
});
document.querySelectorAll('input[name="order"]').forEach(input => {
    input.addEventListener('change', () => {
        tallyOrder = input.value;
        renderTallies();
    });
});

buildTeam();
buildTallies();
onTeamChange();

// Start fetching every sprite once the page itself has finished loading
if (document.readyState === 'complete') {
    preloadSprites();
} else {
    window.addEventListener('load', preloadSprites, { once: true });
}
