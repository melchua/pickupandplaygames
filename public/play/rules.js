// Bananarchy card rules, as data. The engine (engine.js) follows these recipes; it has no card-specific code.
// Edit cards visually at /play/admin, then replace this file with the rules file the editor downloads.
//
// A card:     { key, name, type: action|anytime|reaction|scoring, count, text, art, targets, effect, react, score, hitsEveryone }
// targets:    what the player picks when playing it, in order. Each: { key, pick: banana|player|hand|dir, from, only, optional, notVictim, label }
//             banana from: others | neighbours | anyone | justMoved;   only: notRotten, notSameAs:<key>, notOwnerOf:<key>
//             player from: others | anyone;   only: hasCards, hasBananas, mostBananas, notOwnerOf:<key>
// effect:     steps run in order when the card resolves. Each: { do: <block>, ...settings }. See BLOCKS in engine.js.
//             A step that refers to a target the player skipped (an optional one) is skipped too.
// react:      for reaction cards: { answers: any|monkey|action|anytime, against: anyone|me|others, then: cancel|slip } or { window: "yoink" }
// score:      for scoring cards: { rottenWorth: n } | { unripeWorth: n } | { bonus: "bestBanana" | "bananaTypes" }

export const OFFICIAL_RULES = {
  version: 1,
  handSize: 5,
  bananas: { 0: 8, 1: 16, 2: 4, 3: 4 },
  cards: [
    // ---------- Action (active player only, one per turn) ----------
    { key: "ananab", name: "Ananab Ah-Ah-Urb", type: "action", count: 1, text: "Each player, in reverse order, draws a Banana Card from the deck starting with you",
      effect: [{ do: "everyoneDrawsBanana", order: "reverse" }] },
    { key: "bruhaha", name: "Banana Bru-Ha-Ha", type: "action", count: 1, text: "Each player, in order, draws a Banana Card from the deck starting with you",
      effect: [{ do: "everyoneDrawsBanana", order: "clockwise" }] },
    { key: "republic", name: "Banana Republic", type: "action", count: 1, text: "Swap all your Bananas with the player who has the most unstashed Banana Cards",
      targets: [{ key: "player", pick: "player", from: "others", only: ["mostBananas"], label: "Swap bananas with…" }],
      effect: [{ do: "swapAllBananas", with: "player" }] },
    { key: "split", name: "Banana Split", type: "action", count: 2, text: "Choose a player: Move a Banana Card to each of their neighbours",
      targets: [{ key: "player", pick: "player", from: "anyone", only: ["hasBananas"], label: "Split whose bananas?" }],
      effect: [{ do: "handOutBananas", from: "player", to: "theirNeighbours", chooser: "me" }] },
    { key: "bolshevik", name: "Bolshevik Banana", type: "action", count: 1, text: "The player with the most unstashed Banana Cards gives one to each player, choosing who gets what",
      targets: [{ key: "player", pick: "player", from: "anyone", only: ["mostBananas"], label: "Who has the most bananas?" }],
      effect: [{ do: "handOutBananas", from: "player", to: "everyoneElse", chooser: "owner" }] },
    { key: "gamble", name: "Gamble", type: "action", count: 1, text: "Swap hands with another player",
      targets: [{ key: "player", pick: "player", from: "others", label: "Swap hands with…" }],
      effect: [{ do: "swapHands", with: "player" }] },
    { key: "around", name: "Monkey Around", type: "action", count: 3, text: "Steal a Banana Card. Draw a Monkey Card. Draw a Banana Card",
      targets: [{ key: "banana", pick: "banana", from: "others", optional: true, label: "Pick a banana to steal" }],
      effect: [{ do: "stealBanana", banana: "banana", from: "others" }, { do: "drawMonkeyCards", count: 1 }, { do: "drawBananas", count: 1 }] },
    { key: "mayhem", name: "Monkey Mayhem", type: "action", count: 2, text: "Choose left or right. All players pass their unstashed Bananas in the chosen direction", hitsEveryone: true,
      targets: [{ key: "dir", pick: "dir", label: "Pass bananas which way?" }],
      effect: [{ do: "passAllBananas", dir: "dir" }] },
    { key: "pick", name: "Pick", type: "action", count: 5, text: "Draw a Banana Card from the deck",
      effect: [{ do: "drawBananas", count: 1 }] },
    { key: "pickpluck", name: "Pick & Pluck", type: "action", count: 3, text: "Draw three Banana Cards from the deck",
      effect: [{ do: "drawBananas", count: 3 }] },
    { key: "pluck", name: "Pluck", type: "action", count: 4, text: "Draw two Banana Cards from the deck",
      effect: [{ do: "drawBananas", count: 2 }] },
    { key: "snatch", name: "Snatch", type: "action", count: 2, text: "Steal a Banana Card from your neighbour",
      targets: [{ key: "banana", pick: "banana", from: "neighbours", label: "Pick a banana from a neighbour" }],
      effect: [{ do: "stealBanana", banana: "banana", from: "neighbours" }] },
    { key: "snatchgrab", name: "Snatch & Grab", type: "action", count: 2, text: "Steal a Banana Card from your neighbour and a random Monkey Card from a different player",
      targets: [
        { key: "banana", pick: "banana", from: "neighbours", label: "Pick a banana from a neighbour" },
        { key: "player", pick: "player", from: "others", only: ["notOwnerOf:banana", "hasCards"], optional: true, label: "Grab a random Monkey Card from…" },
      ],
      effect: [{ do: "stealBanana", banana: "banana", from: "neighbours" }, { do: "grabRandomCards", from: "player", count: 1 }] },
    { key: "steal", name: "Steal", type: "action", count: 3, text: "Steal a Banana Card from any player",
      targets: [{ key: "banana", pick: "banana", from: "others", label: "Pick a banana to steal" }],
      effect: [{ do: "stealBanana", banana: "banana", from: "others" }] },

    // ---------- Anytime (anyone, any time during the active player's play) ----------
    { key: "trees", name: "Bananas Don't Grow On Trees You Know", type: "anytime", count: 1, text: "Steal two Banana Cards from any player(s) and reshuffle them into the banana deck",
      targets: [
        { key: "banana", pick: "banana", from: "others", label: "First banana to reshuffle" },
        { key: "banana2", pick: "banana", from: "others", only: ["notSameAs:banana"], optional: true, label: "Second banana to reshuffle" },
      ],
      effect: [{ do: "returnBananasToPile", bananas: ["banana", "banana2"], from: "others" }] },
    { key: "distraction", name: "Clever Distraction", type: "anytime", count: 3, text: "Swap one player's Banana Card with another's",
      targets: [
        { key: "banana", pick: "banana", from: "anyone", label: "Pick the first banana" },
        { key: "banana2", pick: "banana", from: "anyone", only: ["notOwnerOf:banana"], label: "Swap it with…" },
      ],
      effect: [{ do: "swapTwoBananas", a: "banana", b: "banana2" }] },
    { key: "grab", name: "Grab", type: "anytime", count: 4, text: "Steal a random Monkey Card from another player",
      targets: [{ key: "player", pick: "player", from: "others", only: ["hasCards"], label: "Grab from…" }],
      effect: [{ do: "grabRandomCards", from: "player", count: 1 }] },
    { key: "msmdo", name: "Monkey See, Monkey Do", type: "anytime", count: 2, text: "Look at another player's hand, steal one card and play it immediately",
      targets: [{ key: "player", pick: "player", from: "others", only: ["hasCards"], label: "Look at whose hand?" }],
      effect: [{ do: "lookAndTakeCard", from: "player", then: "play" }] },
    { key: "msmponder", name: "Monkey See, Monkey Ponder", type: "anytime", count: 2, text: "Look at another player's hand, steal one Monkey Card",
      targets: [{ key: "player", pick: "player", from: "others", only: ["hasCards"], label: "Look at whose hand?" }],
      effect: [{ do: "lookAndTakeCard", from: "player", then: "keep" }] },
    { key: "smash", name: "Smash", type: "anytime", count: 5, text: "Flip over any one Banana Card to the rotten side",
      targets: [{ key: "banana", pick: "banana", from: "anyone", only: ["notRotten"], label: "Pick a banana to smash" }],
      effect: [{ do: "rotBanana", banana: "banana" }] },
    { key: "snack", name: "Snack", type: "anytime", count: 2, text: "Steal a player's Banana Card and immediately discard it. Then draw a Monkey Card",
      targets: [{ key: "banana", pick: "banana", from: "others", label: "Pick a banana to eat" }],
      effect: [{ do: "eatBanana", banana: "banana", from: "others" }, { do: "drawMonkeyCards", count: 1 }] },
    { key: "gorilla", name: "Surprise Gorilla Attack", type: "anytime", count: 1, text: "Each player discards one Banana Card", hitsEveryone: true,
      effect: [{ do: "everyoneDiscardsBanana" }] },
    { key: "toss", name: "Toss", type: "anytime", count: 3, text: "Give any player's Banana Card to a player other than yourself",
      targets: [
        { key: "banana", pick: "banana", from: "anyone", label: "Pick a banana to toss" },
        { key: "player", pick: "player", from: "others", only: ["notOwnerOf:banana"], notVictim: true, label: "Toss it to…" },
      ],
      effect: [{ do: "giveBanana", banana: "banana", to: "player" }] },
    { key: "trick", name: "Trick", type: "anytime", count: 2, text: "Swap one Monkey Card from your hand for two random Monkey Cards from another player",
      targets: [
        { key: "hand", pick: "hand", label: "Tap one of your cards to give away" },
        { key: "player", pick: "player", from: "others", only: ["hasCards"], label: "Take two random cards from…" },
      ],
      effect: [{ do: "giveCard", card: "hand", to: "player" }, { do: "grabRandomCards", from: "player", count: 2, except: "hand" }] },

    // ---------- Reaction (in response to the card just played) ----------
    { key: "block", name: "Block", type: "reaction", count: 3, text: "Cancel an Anytime Card that was just played against you",
      react: { answers: "anytime", against: "me", then: "cancel" } },
    { key: "denied", name: "Denied!", type: "reaction", count: 3, text: "Cancel a Monkey Card that was just played",
      react: { answers: "any", against: "anyone", then: "cancel" } },
    { key: "shield", name: "Shield", type: "reaction", count: 2, text: "Cancel a Monkey Card that was just played against another player",
      react: { answers: "monkey", against: "others", then: "cancel" } },
    { key: "slip", name: "Slip", type: "reaction", count: 2, text: "Cancel an Anytime Card and immediately play it yourself",
      react: { answers: "anytime", against: "anyone", then: "slip" } },
    { key: "yoink", name: "Yoink", type: "reaction", count: 5, text: "Steal a Banana Card that just changed hands",
      react: { window: "yoink" },
      targets: [{ key: "banana", pick: "banana", from: "justMoved", label: "Yoink which banana?" }],
      effect: [{ do: "stealBanana", banana: "banana", from: "anyone" }] },

    // ---------- Scoring (kept in hand, counted at the end) ----------
    { key: "bread", name: "Bake Banana Bread", type: "scoring", count: 1, text: "Count all your ROTTEN Bananas as 1 point", score: { rottenWorth: 1 } },
    { key: "manifesto", name: "Banana Manifesto", type: "scoring", count: 1, text: "Add 1 point for each type of Banana Card you have", score: { bonus: "bananaTypes" } },
    { key: "smoothie", name: "Banana Smoothie", type: "scoring", count: 1, text: "Double the point value of one of your Banana Cards", score: { bonus: "bestBanana" } },
    { key: "ripening", name: "Ripening Agent", type: "scoring", count: 1, text: "Count all your UNRIPE Bananas as 1 point", score: { unripeWorth: 1 } },
  ],
};
