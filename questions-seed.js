export const CATEGORIES = [
  "Pokédex Entries",
  "Pokémon Lore",
  "Pokémon Anime",
  "Pokémon GO",
  "Pokémon Games"
];

export const POINT_VALUES = [100, 200, 300, 400, 500];

export function createInitialBoard() {
  const rawQuestions = [
    // 0: Pokédex Entries
    [
      {
        points: 100,
        difficulty: "Easy",
        question: "Which Kanto starter's tail flame is said to indicate its life force, burning brightly when healthy and weakly when ill?",
        answer: "Charmander",
        hint: "It is a Fire-type lizard Pokémon (#0004)."
      },
      {
        points: 200,
        difficulty: "Easy",
        question: "Which Generation I Psychic-type Pokémon is described in Pokédex entries as having an IQ of roughly 5,000 and remembering everything it has ever experienced?",
        answer: "Alakazam",
        hint: "It holds two spoons and evolves from Kadabra."
      },
      {
        points: 300,
        difficulty: "Medium",
        question: "Which Ground-type Pokémon wears the skull of its deceased mother as a helmet, causing its cries to echo mournfully inside?",
        answer: "Cubone",
        hint: "It evolves into Marowak."
      },
      {
        points: 400,
        difficulty: "Medium",
        question: "Which Johto Fire/Rock Pokémon's Pokédex entry famously states its body temperature is about 18,000°F (10,000°C), hotter than the surface of the Sun?",
        answer: "Magcargo",
        hint: "It is the evolved form of Slugma."
      },
      {
        points: 500,
        difficulty: "Hard",
        question: "Which Hoenn Bug/Ghost Pokémon's Pokédex entry warns that anyone who peeks into the crack on its back will have their spirit stolen?",
        answer: "Shedinja",
        hint: "It appears in an empty party slot when Nincada evolves."
      }
    ],
    // 1: Pokémon Lore
    [
      {
        points: 100,
        difficulty: "Easy",
        question: "Which Mythical Pokémon is known in Sinnoh mythology as 'The Original One,' said to have shaped the universe with its thousand arms?",
        answer: "Arceus",
        hint: "It can change its type using elemental Plates."
      },
      {
        points: 200,
        difficulty: "Easy",
        question: "In Johto lore, which Legendary Pokémon resurrected the three Pokémon that perished in the Brass Tower fire, creating Raikou, Entei, and Suicune?",
        answer: "Ho-Oh",
        hint: "It is the box mascot of Pokémon Gold and HeartGold."
      },
      {
        points: 300,
        difficulty: "Medium",
        question: "In Kalos history, which ancient king built the Ultimate Weapon 3,000 years ago to revive his beloved Floette?",
        answer: "AZ",
        hint: "His name consists of the first and last letters of the English alphabet."
      },
      {
        points: 400,
        difficulty: "Medium",
        question: "Which Legendary trio from Sinnoh mythology represents Knowledge, Emotion, and Willpower?",
        answer: "The Lake Guardians (Uxie, Mesprit, and Azelf)",
        hint: "They reside in Lakes Acuity, Verity, and Valor."
      },
      {
        points: 500,
        difficulty: "Hard",
        question: "In Unova mythology, Reshiram, Zekrom, and Kyurem were once a single unified Pokémon referred to by what title?",
        answer: "The Original Dragon",
        hint: "It split when twin heroes argued over truth and ideals."
      }
    ],
    // 2: Pokémon Anime
    [
      {
        points: 100,
        difficulty: "Easy",
        question: "What was the very first Pokémon Ash Ketchum ever officially caught in the wild?",
        answer: "Caterpie",
        hint: "Misty was terrified of it in Viridian Forest."
      },
      {
        points: 200,
        difficulty: "Easy",
        question: "Which Pokémon from Team Rocket taught itself to speak human language to impress a female Pokémon named Meowzie?",
        answer: "Meowth",
        hint: "It is the Scratch Cat Pokémon."
      },
      {
        points: 300,
        difficulty: "Medium",
        question: "In the Alola anime series, Ash won his first official regional Pokémon League conference. What was the name of that tournament?",
        answer: "The Manalo Conference (Alola League)",
        hint: "He defeated Gladion in the finals."
      },
      {
        points: 400,
        difficulty: "Medium",
        question: "In the Kanto episode 'Bye Bye Butterfree,' which Pokémon did Ash release so it could migrate across the sea with its pink mate?",
        answer: "Butterfree",
        hint: "It evolved from Ash's Metapod."
      },
      {
        points: 500,
        difficulty: "Hard",
        question: "In the Masters Eight Tournament finals of Pokémon Journeys, which undefeated Champion did Ash defeat to become the Monarch?",
        answer: "Leon",
        hint: "He is the Champion of the Galar region."
      }
    ],
    // 3: Pokémon GO
    [
      {
        points: 100,
        difficulty: "Easy",
        question: "What are the names of the three teams trainers can choose from upon reaching Level 5 in Pokémon GO?",
        answer: "Team Instinct, Team Mystic, and Team Valor",
        hint: "Their mascots are Zapdos, Articuno, and Moltres."
      },
      {
        points: 200,
        difficulty: "Easy",
        question: "Which Pokémon Professor guides trainers in Pokémon GO and rewards Candy when you transfer Pokémon to him?",
        answer: "Professor Willow",
        hint: "Named after a tree with drooping branches."
      },
      {
        points: 300,
        difficulty: "Medium",
        question: "Which Steel-type Mythical Pokémon can be encountered in Pokémon GO by opening a Mystery Box obtained via Pokémon HOME or Pokémon: Let's Go?",
        answer: "Meltan",
        hint: "It evolves into Melmetal using 400 Candy."
      },
      {
        points: 400,
        difficulty: "Medium",
        question: "What is the name of the recurring monthly Pokémon GO event featuring one spotlight Pokémon with boosted Shiny odds and an exclusive move?",
        answer: "Community Day",
        hint: "It usually runs for three hours on a weekend."
      },
      {
        points: 500,
        difficulty: "Hard",
        question: "In Pokémon GO, what nickname must you give an Eevee to guarantee its one-time evolution into Umbreon?",
        answer: "Tamao",
        hint: "Named after one of the Kimono Girls from Johto."
      }
    ],
    // 4: Pokémon Games
    [
      {
        points: 100,
        difficulty: "Easy",
        question: "What is the name of the player character's starting hometown in Pokémon Red, Blue, and Yellow?",
        answer: "Pallet Town",
        hint: "Professor Oak's laboratory is located here."
      },
      {
        points: 200,
        difficulty: "Easy",
        question: "Which Pokémon type was introduced in Generation VI (Pokémon X and Y) largely to balance Dragon-type Pokémon?",
        answer: "Fairy",
        hint: "Sylveon is a pure example of this type."
      },
      {
        points: 300,
        difficulty: "Medium",
        question: "In Pokémon Gold, Silver, and Crystal, where must the player travel to challenge the silent former Kanto Champion, Red?",
        answer: "Mt. Silver",
        hint: "Located on the border between Johto and Kanto."
      },
      {
        points: 400,
        difficulty: "Medium",
        question: "Which generation of core Pokémon games introduced the Physical/Special split, separating move category from elemental type?",
        answer: "Generation IV (Pokémon Diamond and Pearl)",
        hint: "The Sinnoh region games on Nintendo DS."
      },
      {
        points: 500,
        difficulty: "Hard",
        question: "What is the name of the post-game battle park in Pokémon Emerald featuring seven Frontier Brains and seven distinct battle facilities?",
        answer: "The Battle Frontier",
        hint: "Includes the Battle Tower, Battle Dome, and Battle Pike."
      }
    ]
  ];

  const board = {};
  CATEGORIES.forEach((category, cIdx) => {
    rawQuestions[cIdx].forEach((q, rIdx) => {
      const id = `q_${cIdx}_${rIdx}`;
      board[id] = {
        id,
        categoryIndex: cIdx,
        rowIndex: rIdx,
        category,
        points: q.points,
        difficulty: q.difficulty,
        question: q.question,
        answer: q.answer,
        hint: q.hint || "",
        imageUrl: "",
        used: false
      };
    });
  });

  return board;
}