// The Conquerors of Wraeclast campaign battles (Path of Exile 2) for the Field battles tab: the Supplies and the
// army Power each asks for and which troops the enemy brings, from the game's 1.0 data as listed in
// https://ninthskygames.com/en/poe2/guides/conquerors-of-wraeclast-army-battles-guide.
//
// requiredPower is what YOU need to start the battle. Guides often print it as the enemy's Power, but
// the game's own window shows both: Threatened Village asks for 114 and the enemy has 234.
//
// layout is the enemy formation, only where a screenshot of the mission window shows it: columns,
// the enemy Power on that screen, and the cards as [troop id, count], row I (front) from left to right, then
// row II. The other missions list their troops only; the player copies the cards from the game.
export const MISSIONS = [
  { act: 1, name: 'Forest Outpost', supplies: 10, requiredPower: 42, troops: ['ezomyte-soldier', 'ezomyte-sharpshooter'] },
  { act: 1, name: 'Corrupted Hamlet', supplies: 35, requiredPower: 80, troops: ['ezomyte-soldier', 'ezomyte-sharpshooter', 'ezomyte-cleaver'] },
  {
    act: 1, name: 'Threatened Village', supplies: 55, requiredPower: 114,
    troops: ['ezomyte-soldier', 'ezomyte-sharpshooter', 'ezomyte-cleaver', 'iron-thaumaturgist'],
    // Screenshot in https://raiddex.com/en/path-of-exile-2/guides/conquerors-army
    layout: {
      columns: 2, power: 234,
      slots: [['ezomyte-soldier', 12], ['ezomyte-cleaver', 15], ['ezomyte-sharpshooter', 18], ['iron-thaumaturgist', 3]],
    },
  },
  { act: 1, name: 'Crimson Cemetery', supplies: 40, requiredPower: 81, troops: ['gargoyle-demon', 'skulking-ghoul', 'spined-necromancer'] },
  { act: 1, name: 'Ogham Prison', supplies: 75, requiredPower: 220, troops: ['ezomyte-soldier', 'ezomyte-sharpshooter', 'ezomyte-cleaver', 'iron-thaumaturgist', 'skulking-ghoul'] },
  {
    act: 2, name: 'Bandit Caravan', supplies: 100, requiredPower: 157,
    troops: ['faridun-butcher', 'faridun-javelineer', 'faridun-spearwoman', 'faridun-heavy-infantry'],
    // Screenshot in https://pathofexile.gg/conquerors-of-wraeclast-army-troops-guide/
    layout: {
      columns: 3, power: 346,
      slots: [['faridun-javelineer', 19], ['faridun-heavy-infantry', 12], ['faridun-butcher', 4], ['faridun-spearwoman', 14], ['faridun-javelineer', 9], null],
    },
  },
  { act: 2, name: 'Sacred Temple', supplies: 150, requiredPower: 306, troops: ['bewitching-serpent', 'faridun-tormentor', 'faridun-javelineer', 'faridun-swordsman'] },
  { act: 2, name: 'Arid Reservoir', supplies: 200, requiredPower: 395, troops: ['faridun-corpse-strider', 'faridun-heavy-infantry', 'faridun-javelineer', 'faridun-butcher'] },
  { act: 2, name: 'Serpent Clan Stronghold', supplies: 125, requiredPower: 288, troops: ['serpent-clan', 'bewitching-serpent', 'lost-men-brute'] },
  { act: 2, name: 'Fortified Gate', supplies: 125, requiredPower: 261, troops: ['faridun-javelineer', 'faridun-spearwoman', 'faridun-tormentor'] },
  { act: 3, name: 'Azak Village', supplies: 275, requiredPower: 402, troops: ['azak-throatcutter', 'azak-mauler', 'azak-shaman', 'azak-spearfighter'] },
  { act: 3, name: 'Imperilled Encampment', supplies: 225, requiredPower: 340, troops: ['azak-spearfighter', 'azak-shaman', 'azak-throatcutter'] },
  { act: 3, name: 'Menacing Ritual Site', supplies: 325, requiredPower: 412, troops: ['quadrilla', 'cultist-archer', 'cultist-witch', 'skeleton-spriggan'] },
  { act: 3, name: 'Foreboding Village', supplies: 375, requiredPower: 549, troops: ['quadrilla', 'skeleton-spriggan', 'cultist-archer', 'cultist-witch'] },
  { act: 4, name: 'Kinfolk Bestiary', supplies: 375, requiredPower: 769, troops: ['drudge-osseodon', 'subdued-behemoth', 'elephant-tortoise', 'wardrum-kin', 'shaman-kin'] },
  { act: 4, name: 'Lost Men Ritual Site', supplies: 375, requiredPower: 725, troops: ['lost-men-brute', 'lost-men-zealot', 'drudge-osseodon', 'bewitching-serpent'] },
  { act: 4, name: 'Raider Village', supplies: 475, requiredPower: 801, troops: ['blackbark-demolisher', 'karui-warrior', 'spearfisher', 'ancestral-channeler', 'primal-spirit'] },
  { act: 4, name: 'Embattled Tribe', supplies: 375, requiredPower: 761, troops: ['tasalio-trawler', 'spearfisher', 'karui-warrior', 'ancestral-hornbearer', 'ancestral-warrior', 'primal-spirit', 'ancestral-channeler'] },
  { act: 5, name: 'Garrisoned Estate', supplies: 600, requiredPower: 873, troops: ['gemling-shieldbearer', 'gemling-sniper'] },
  { act: 5, name: 'Twilight Watchtower', supplies: 550, requiredPower: 932, troops: ['twilight-order-soldier', 'twilight-order-officer', 'twilight-order-priest', 'faithful-archer'] },
  { act: 5, name: 'Enslavement Quarry', supplies: 500, requiredPower: 789, troops: ['faithful-archer', 'twilight-order-soldier', 'righteous-axewielder'] },
  { act: 5, name: 'Heretical Temple', supplies: 650, requiredPower: 1231, troops: ['gemling-shieldbearer', 'gemling-sniper'] },
];
