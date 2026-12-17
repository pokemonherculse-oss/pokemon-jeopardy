export const CATEGORIES = [
  "Pokédex Entries",
  "Pokémon Lore",
  "Pokémon Anime",
  "Pokémon GOH",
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
        question: "Which Pokémon's Pokédex entry claims that it was formed from the spirits of children who died while lost in the mountains?",
        answer: "Phantump",
        hint: "It is a Ghost/Grass-type tree stump Pokémon."
      },
      {
        points: 200,
        difficulty: "Easy",
        question: "Which Pokémon is said to steal the life force of children who wander into forests?",
        answer: "Litwick",
        hint: "It pretends to be a guiding light with its candle flame."
      },
      {
        points: 300,
        difficulty: "Medium",
        question: "Which Pokémon's Pokédex entry claims that it once swallowed a child who mistook it for a Pokémon?",
        answer: "Palossand",
        hint: "A Ghost/Ground-type sandcastle Pokémon from Alola."
      },
      {
        points: 400,
        difficulty: "Medium",
        question: "Which Pokémon is said to have a flame that burns the souls of those it touches?",
        answer: "Chandelure",
        hint: "The final evolution of Litwick."
      },
      {
        points: 500,
        difficulty: "Hard",
        question: "Which Pokémon's Pokédex entry says that looking into its eyes can steal your spirit?",
        answer: "Sableye",
        hint: "A Dark/Ghost-type Pokémon with gem-like eyes."
      }
    ],
    // 1: Pokémon Lore
    [
      {
        points: 100,
        difficulty: "Easy",
        question: "According to Pokémon mythology, which Pokémon hatched from an egg before the universe existed?",
        answer: "Arceus",
        hint: "Known as 'The Original One' in Sinnoh."
      },
      {
        points: 200,
        difficulty: "Easy",
        question: "Which Legendary Pokémon was split into Reshiram, Zekrom and Kyurem?",
        answer: "The Original Dragon",
        hint: "It split when twin heroes fought over truth and ideals."
      },
      {
        points: 300,
        difficulty: "Medium",
        question: "What are the names of the three Pokémon that guard the Tree of Life in the movie Volcanion and the Mechanical Marvel?",
        answer: "Regirock, Regice, and Registeel",
        hint: "The Hoenn Legendary Titans."
      },
      {
        points: 400,
        difficulty: "Medium",
        question: "Which Pokémon is believed to have created the Lake Guardians?",
        answer: "Arceus",
        hint: "It created Uxie, Mesprit, and Azelf to give spirit to the world."
      },
      {
        points: 500,
        difficulty: "Hard",
        question: "What is the name of the ancient civilization associated with the Regi Pokémon and the sealed chambers in Hoenn?",
        answer: "The Ancient People of Hoenn",
        hint: "They wrote their warnings in Braille inside the Sealed Chamber."
      }
    ],
    // 2: Pokémon Anime
    [
      {
        points: 100,
        difficulty: "Easy",
        question: "What was the name of the tournament where Ash finally defeated Leon?",
        answer: "World Coronation Series (Masters Eight Tournament)",
        hint: "The global championship featured in Pokémon Journeys."
      },
      {
        points: 200,
        difficulty: "Easy",
        question: "Which Pokémon did Tobias use to defeat Ash's Sceptile in the Sinnoh League?",
        answer: "Latios",
        hint: "It was sent out right after Sceptile defeated Darkrai."
      },
      {
        points: 300,
        difficulty: "Medium",
        question: "What was the name of the organization that tried to control the Legendary Pokémon Necrozma?",
        answer: "Team Rocket (Matori Matrix)",
        hint: "An elite unit led by Giovanni's secretary."
      },
      {
        points: 400,
        difficulty: "Medium",
        question: "Which of Ash's Pokémon defeated Drake's Dragonite in the Orange League?",
        answer: "Pikachu",
        hint: "It landed a Thunder attack while riding on Dragonite's head."
      },
      {
        points: 500,
        difficulty: "Hard",
        question: "What was the name of the island where Ash's Lycanroc completed its evolution?",
        answer: "Akala Island",
        hint: "It evolved into Dusk Form at the Ruins of Life."
      }
    ],
    // 3: Pokémon GOH
    [
      {
        points: 100,
        difficulty: "Easy",
        question: "Which Legendary Pokémon did Goh encounter at the beginning of his journey alongside Ash?",
        answer: "Lugia",
        hint: "They rode on its back in Vermilion City."
      },
      {
        points: 200,
        difficulty: "Easy",
        question: "Which Pokémon did Goh catch after participating in the Bug-Catching Contest?",
        answer: "Pinsir",
        hint: "A Bug-type Pokémon with large pincers."
      },
      {
        points: 300,
        difficulty: "Medium",
        question: "What is the name of Goh's fully evolved Sobble?",
        answer: "Inteleon",
        hint: "The Secret Agent Pokémon."
      },
      {
        points: 400,
        difficulty: "Medium",
        question: "Which Pokémon did Goh use to battle Mewtwo alongside Ash?",
        answer: "Cinderace",
        hint: "Goh's first partner Pokémon from Galar."
      },
      {
        points: 500,
        difficulty: "Hard",
        question: "Which Pokémon did Goh catch in the Crown Tundra after encountering it with Gary?",
        answer: "Regieleki",
        hint: "An Electric-type Legendary Titan (Gary caught Regidrago)."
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
