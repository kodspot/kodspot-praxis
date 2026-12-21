// A fictional college for the demo (Kishan, 14 Dec 2026).
// Every name is made up; no real people, brands or alcoholic preparations.
// Practicals are dated in days from the day the demo is filled.

/** [name, unit code, category, other names, college rate or null] — rate = [price in paise, pack quantity, pack unit code] */
export const INGREDIENTS: readonly (readonly [
  string,
  string,
  string,
  readonly string[],
  readonly [number, number, string] | null,
])[] = [
  // Vegetables
  ['Tomato', 'g', 'Vegetables', ['Tamatar'], [4000, 1, 'kg']],
  ['Onion', 'g', 'Vegetables', ['Pyaaz', 'Kanda'], [3500, 1, 'kg']],
  ['Potato', 'g', 'Vegetables', ['Aloo', 'Batata'], [3000, 1, 'kg']],
  ['Carrot', 'g', 'Vegetables', ['Gajar'], [5000, 1, 'kg']],
  ['Green peas', 'g', 'Vegetables', ['Matar', 'Vatana'], [8000, 1, 'kg']],
  ['French beans', 'g', 'Vegetables', ['Farasbi'], [7000, 1, 'kg']],
  ['Cauliflower', 'g', 'Vegetables', ['Phool gobhi', 'Flower'], [4000, 1, 'kg']],
  ['Capsicum', 'g', 'Vegetables', ['Shimla mirch', 'Dhobli mirchi'], [8000, 1, 'kg']],
  ['Beetroot', 'g', 'Vegetables', ['Chukandar'], [4500, 1, 'kg']],
  ['Cucumber', 'g', 'Vegetables', ['Kheera', 'Kakdi'], [4000, 1, 'kg']],
  ['Green chilli', 'g', 'Vegetables', ['Hari mirch', 'Hirvi mirchi'], [8000, 1, 'kg']],
  ['Ginger', 'g', 'Vegetables', ['Adrak', 'Aale'], [12000, 1, 'kg']],
  ['Garlic', 'g', 'Vegetables', ['Lahsun', 'Lasun'], [20000, 1, 'kg']],
  ['Lemon', 'pc', 'Vegetables', ['Nimbu', 'Limbu'], [6000, 1, 'dozen']],
  // Herbs
  ['Coriander leaves', 'g', 'Herbs', ['Hara dhania', 'Kothimbir'], [1500, 100, 'g']],
  ['Mint leaves', 'g', 'Herbs', ['Pudina'], null],
  ['Kasuri methi', 'g', 'Herbs', ['Dried fenugreek leaves'], null],
  // Dairy
  ['Paneer', 'g', 'Dairy', ['Cottage cheese'], [42000, 1, 'kg']],
  ['Milk', 'ml', 'Dairy', ['Doodh', 'Dudh'], [6800, 1, 'l']],
  ['Curd', 'g', 'Dairy', ['Dahi'], [8000, 1, 'kg']],
  ['Fresh cream', 'ml', 'Dairy', ['Malai'], [22000, 1, 'l']],
  ['Butter', 'g', 'Dairy', ['Makhan', 'Loni'], [29000, 500, 'g']],
  ['Khoya', 'g', 'Dairy', ['Mawa'], [40000, 1, 'kg']],
  // Oils and fats
  ['Ghee', 'g', 'Oils and fats', ['Tup'], [65000, 1, 'kg']],
  ['Refined oil', 'ml', 'Oils and fats', ['Sunflower oil', 'Tel'], [17000, 1, 'l']],
  // Staples
  ['Whole wheat flour', 'g', 'Staples', ['Atta', 'Gavhache peeth'], [4500, 1, 'kg']],
  ['Refined flour', 'g', 'Staples', ['Maida'], [4500, 1, 'kg']],
  ['Basmati rice', 'g', 'Staples', ['Basmati chawal', 'Tandul'], [11000, 1, 'kg']],
  ['Bread crumbs', 'g', 'Staples', [], [6000, 200, 'g']],
  ['Salt', 'g', 'Staples', ['Namak', 'Meeth'], [2800, 1, 'kg']],
  ['Boondi', 'g', 'Staples', ['Khari boondi'], [5000, 250, 'g']],
  // Pulses
  ['Toor dal', 'g', 'Pulses', ['Arhar dal', 'Tur dal'], [16000, 1, 'kg']],
  // Sweeteners
  ['Sugar', 'g', 'Sweeteners', ['Cheeni', 'Sakhar'], [4500, 1, 'kg']],
  // Spices
  ['Turmeric powder', 'g', 'Spices', ['Haldi', 'Halad'], [6000, 200, 'g']],
  ['Kashmiri chilli powder', 'g', 'Spices', ['Kashmiri lal mirch'], [12000, 200, 'g']],
  ['Coriander powder', 'g', 'Spices', ['Dhania powder', 'Dhane pood'], [5000, 200, 'g']],
  ['Garam masala', 'g', 'Spices', [], [9000, 100, 'g']],
  ['Cumin seeds', 'g', 'Spices', ['Jeera', 'Jire'], [10000, 200, 'g']],
  ['Coriander seeds', 'g', 'Spices', ['Sabut dhania', 'Dhane'], [4000, 200, 'g']],
  ['Dry red chilli', 'g', 'Spices', ['Sukhi lal mirch', 'Lal mirchi'], [6000, 200, 'g']],
  ['Black pepper', 'g', 'Spices', ['Kali mirch', 'Miri'], [8000, 100, 'g']],
  ['Green cardamom', 'g', 'Spices', ['Elaichi', 'Velchi'], [30000, 100, 'g']],
  ['Cloves', 'g', 'Spices', ['Laung', 'Lavang'], [12000, 100, 'g']],
  ['Cinnamon', 'g', 'Spices', ['Dalchini'], [6000, 100, 'g']],
  ['Bay leaf', 'g', 'Spices', ['Tej patta', 'Tamalpatra'], null],
  ['Asafoetida', 'g', 'Spices', ['Hing'], null],
  ['Chaat masala', 'g', 'Spices', [], null],
  ['Sesame seeds', 'g', 'Spices', ['Til'], null],
  // Nuts
  ['Dry coconut', 'g', 'Nuts', ['Khopra', 'Sukha khobra'], [30000, 1, 'kg']],
  ['Cashew nuts', 'g', 'Nuts', ['Kaju'], [25000, 250, 'g']],
  ['Almonds', 'g', 'Nuts', ['Badam'], [22000, 250, 'g']],
  ['Raisins', 'g', 'Nuts', ['Kishmish', 'Manuka'], [9000, 250, 'g']],
];

/** Service materials for activities: [name, unit code, category] */
export const MATERIALS: readonly (readonly [string, string, string])[] = [
  ['Table cloth', 'pc', 'Linen'],
  ['Napkin', 'pc', 'Linen'],
  ['Dinner plate', 'pc', 'Crockery'],
  ['Quarter plate', 'pc', 'Crockery'],
  ['Soup bowl', 'pc', 'Crockery'],
  ['Cruet set', 'pc', 'Crockery'],
  ['Bread basket', 'pc', 'Crockery'],
  ['Dinner knife', 'pc', 'Cutlery'],
  ['Dinner fork', 'pc', 'Cutlery'],
  ['Soup spoon', 'pc', 'Cutlery'],
  ['Dessert spoon', 'pc', 'Cutlery'],
  ['Water goblet', 'pc', 'Glassware'],
  ['Chair', 'pc', 'Furniture'],
  ['Centrepiece', 'pc', 'Decor'],
];

export interface DemoDish {
  code: string;
  name: string;
  course: string;
  pax: number;
  minutes: number | null;
  temperature: number | null;
  prep: number | null;
  method: string;
  lines: readonly (readonly [string, number, string, string | null])[];
}

export const DISHES: readonly DemoDish[] = [
  {
    code: 'IND-01',
    name: 'Cream of tomato soup',
    course: 'soup',
    pax: 10,
    minutes: 35,
    temperature: 95,
    prep: 15,
    method: [
      '1. Melt half the butter in a heavy-bottomed pan; sweat the onion, carrot, garlic and bay leaf for 4 to 5 minutes without colour.',
      '2. Add the tomatoes and 1.5 litres of water; bring to the boil and simmer for 20 minutes until the vegetables are soft.',
      '3. Remove the bay leaf, blend until smooth and pass through a fine strainer.',
      '4. In a separate pan cook the remaining butter and the flour to a blond roux; whisk in the cold milk to a smooth sauce.',
      '5. Whisk the tomato purée into the sauce, simmer for 5 minutes and season with salt, sugar and pepper.',
      '6. Finish with the cream off the heat; serve 200 ml per portion with a swirl of cream.',
    ].join('\n'),
    lines: [
      ['Tomato', 1500, 'g', 'washed and roughly chopped'],
      ['Onion', 150, 'g', 'roughly chopped'],
      ['Carrot', 100, 'g', 'peeled and sliced'],
      ['Garlic', 15, 'g', 'peeled and crushed'],
      ['Bay leaf', 2, 'g', null],
      ['Butter', 60, 'g', null],
      ['Refined flour', 40, 'g', 'sieved'],
      ['Milk', 500, 'ml', 'chilled'],
      ['Fresh cream', 150, 'ml', null],
      ['Sugar', 20, 'g', null],
      ['Salt', 15, 'g', null],
      ['Black pepper', 3, 'g', 'freshly crushed'],
    ],
  },
  {
    code: 'IND-02',
    name: 'Veg cutlet',
    course: 'starter',
    pax: 10,
    minutes: 20,
    temperature: 180,
    prep: 30,
    method: [
      '1. Heat 2 tbsp oil and sauté the onion, green chilli and ginger until soft; add the blanched vegetables and cook dry for 3 to 4 minutes.',
      '2. Combine with the mashed potato, spices, salt and coriander; cool the mixture completely.',
      '3. Divide into 20 portions of 50 g and shape into oval cutlets 1 cm thick.',
      '4. Dip each cutlet in the flour batter, coat evenly with bread crumbs and chill for 10 minutes to set.',
      '5. Deep-fry at 180 °C in small batches until golden, 3 to 4 minutes; drain on absorbent paper.',
      '6. Serve two cutlets per portion, hot, with a salad garnish.',
    ].join('\n'),
    lines: [
      ['Potato', 600, 'g', 'boiled, peeled and mashed'],
      ['Carrot', 150, 'g', 'finely chopped and blanched'],
      ['French beans', 100, 'g', 'finely chopped and blanched'],
      ['Green peas', 100, 'g', 'blanched and lightly crushed'],
      ['Onion', 100, 'g', 'finely chopped'],
      ['Green chilli', 10, 'g', 'finely chopped'],
      ['Ginger', 10, 'g', 'finely grated'],
      ['Coriander leaves', 20, 'g', 'washed and finely chopped'],
      ['Garam masala', 5, 'g', null],
      ['Kashmiri chilli powder', 5, 'g', null],
      ['Salt', 12, 'g', null],
      ['Refined flour', 80, 'g', 'whisked with 150 ml water to a smooth batter'],
      ['Bread crumbs', 200, 'g', null],
      ['Refined oil', 1000, 'ml', 'for deep-frying'],
    ],
  },
  {
    code: 'IND-03',
    name: 'Paneer do-pyaaz',
    course: 'main_veg',
    pax: 10,
    minutes: 30,
    temperature: null,
    prep: 25,
    method: [
      '1. Toss the onion petals and capsicum in 1 tbsp oil over high heat for 2 minutes, keeping them crunchy; set aside.',
      '2. Heat the remaining oil, crackle the cumin and fry the chopped onion until golden brown, 8 to 10 minutes.',
      '3. Add the ginger-garlic paste and green chilli and sauté for 1 minute; add the powdered spices with a splash of water and cook until the oil separates.',
      '4. Add the tomato purée and salt; cook for 8 minutes until the masala is thick and glossy.',
      '5. Add the paneer, onion petals and capsicum; simmer for 3 minutes, then finish with kasuri methi, garam masala and cream.',
      '6. Garnish with coriander and serve 150 g per portion.',
    ].join('\n'),
    lines: [
      ['Paneer', 1000, 'g', 'cut into 2 cm cubes'],
      ['Onion', 600, 'g', 'half finely chopped, half cut into 2 cm petals'],
      ['Tomato', 400, 'g', 'blanched and puréed'],
      ['Capsicum', 150, 'g', 'cut into 2 cm squares'],
      ['Ginger', 20, 'g', 'ground to a paste with the garlic'],
      ['Garlic', 20, 'g', 'ground to a paste with the ginger'],
      ['Green chilli', 10, 'g', 'slit'],
      ['Cumin seeds', 5, 'g', null],
      ['Turmeric powder', 3, 'g', null],
      ['Kashmiri chilli powder', 10, 'g', null],
      ['Coriander powder', 10, 'g', null],
      ['Garam masala', 5, 'g', null],
      ['Kasuri methi', 3, 'g', 'crushed between the palms'],
      ['Fresh cream', 100, 'ml', null],
      ['Refined oil', 120, 'ml', null],
      ['Salt', 15, 'g', null],
      ['Coriander leaves', 20, 'g', 'finely chopped'],
    ],
  },
  {
    code: 'IND-04',
    name: 'Veg Kolhapuri',
    course: 'main_veg',
    pax: 10,
    minutes: 40,
    temperature: null,
    prep: 30,
    method: [
      '1. Dry-roast the red chillies, coriander seeds, cumin, pepper, cloves, cinnamon and sesame on low heat until aromatic; add the coconut and roast to light brown.',
      '2. Fry the sliced onion in 2 tbsp oil until deep brown; grind with the roasted spices, ginger, garlic and a little water to a smooth Kolhapuri masala.',
      '3. Shallow-fry the potato and cauliflower in 3 tbsp oil until lightly coloured; boil the carrot, beans and peas until just tender and refresh.',
      '4. Heat the remaining oil, sauté the chopped onion until golden, add the tomato and turmeric and cook until soft.',
      '5. Add the ground masala and cook on low heat for 8 to 10 minutes until the oil separates; add 400 ml water and the salt for a thick gravy.',
      '6. Add all the vegetables and simmer for 5 minutes; check the seasoning, garnish with coriander and serve 150 g per portion.',
    ].join('\n'),
    lines: [
      ['Cauliflower', 300, 'g', 'cut into small florets and blanched'],
      ['Potato', 250, 'g', 'peeled and cut into 1.5 cm dice'],
      ['Carrot', 200, 'g', 'peeled and cut into 1.5 cm dice'],
      ['French beans', 150, 'g', 'cut into 2 cm lengths'],
      ['Green peas', 150, 'g', null],
      ['Capsicum', 100, 'g', 'cut into 1.5 cm dice'],
      ['Onion', 400, 'g', 'half sliced for the masala, half finely chopped'],
      ['Tomato', 400, 'g', 'finely chopped'],
      ['Dry coconut', 80, 'g', 'grated'],
      ['Sesame seeds', 15, 'g', null],
      ['Dry red chilli', 15, 'g', 'stalks removed'],
      ['Coriander seeds', 15, 'g', null],
      ['Cumin seeds', 5, 'g', null],
      ['Black pepper', 3, 'g', null],
      ['Cloves', 2, 'g', null],
      ['Cinnamon', 3, 'g', null],
      ['Ginger', 20, 'g', 'peeled and chopped'],
      ['Garlic', 25, 'g', 'peeled'],
      ['Turmeric powder', 3, 'g', null],
      ['Refined oil', 150, 'ml', null],
      ['Salt', 18, 'g', null],
      ['Coriander leaves', 20, 'g', 'finely chopped'],
    ],
  },
  {
    code: 'IND-05',
    name: 'Chapati',
    course: 'indian_breads',
    pax: 10,
    minutes: 25,
    temperature: 200,
    prep: 40,
    method: [
      '1. Sieve the flour with the salt; add the oil and about 500 ml lukewarm water gradually and knead to a soft, pliable dough for 8 to 10 minutes.',
      '2. Cover with a damp cloth and rest for 30 minutes.',
      '3. Divide into 20 balls of about 65 g; roll each to an even 15 cm disc, dusting lightly.',
      '4. Cook on a hot tawa for 30 seconds until bubbles appear, turn and cook until brown spots form, then puff over an open flame with tongs.',
      '5. Brush with ghee, stack in a cloth-lined bread basket and serve two per portion, hot.',
    ].join('\n'),
    lines: [
      ['Whole wheat flour', 800, 'g', 'sieved'],
      ['Salt', 8, 'g', null],
      ['Refined oil', 30, 'ml', null],
      ['Ghee', 60, 'g', 'melted, for brushing'],
    ],
  },
  {
    code: 'IND-06',
    name: 'Green peas pulao',
    course: 'rice',
    pax: 10,
    minutes: 25,
    temperature: null,
    prep: 25,
    method: [
      '1. Drain the soaked rice for 10 minutes.',
      '2. Heat the ghee in a heavy pan, crackle the whole spices and fry the onion to light golden.',
      '3. Add the peas and green chilli and sauté for 2 minutes; add the rice and toss gently for 2 minutes without breaking the grains.',
      '4. Add 1.4 litres of boiling water and the salt; boil uncovered on high heat until the water level drops to the surface of the rice.',
      '5. Cover tightly and cook on the lowest heat (dum) for 10 to 12 minutes; rest for 5 minutes off the heat.',
      '6. Fluff with a fork and serve 150 g per portion.',
    ].join('\n'),
    lines: [
      ['Basmati rice', 800, 'g', 'washed and soaked 20 min'],
      ['Green peas', 300, 'g', null],
      ['Onion', 200, 'g', 'thinly sliced'],
      ['Ghee', 80, 'g', null],
      ['Cumin seeds', 5, 'g', null],
      ['Bay leaf', 2, 'g', null],
      ['Cinnamon', 3, 'g', null],
      ['Cloves', 2, 'g', null],
      ['Green cardamom', 3, 'g', 'lightly crushed'],
      ['Green chilli', 10, 'g', 'slit'],
      ['Salt', 18, 'g', null],
    ],
  },
  {
    code: 'IND-07',
    name: 'Dal tadka',
    course: 'dal',
    pax: 10,
    minutes: 35,
    temperature: null,
    prep: 30,
    method: [
      '1. Pressure-cook the dal with 1.2 litres of water, the turmeric and the salt for 4 whistles, about 15 minutes; whisk smooth.',
      '2. Heat half the ghee, sauté the onion until light golden, then add the ginger, green chilli and tomato and cook until soft.',
      '3. Add the cooked dal, adjust with hot water to a pouring consistency and simmer for 5 minutes.',
      '4. For the tadka, heat the remaining ghee, crackle the cumin, fry the garlic until golden, then add the red chilli, asafoetida and chilli powder off the heat.',
      '5. Pour the tadka over the dal at once; finish with lemon juice and coriander and serve 150 ml per portion.',
    ].join('\n'),
    lines: [
      ['Toor dal', 400, 'g', 'washed and soaked 30 min'],
      ['Turmeric powder', 3, 'g', null],
      ['Salt', 15, 'g', null],
      ['Onion', 150, 'g', 'finely chopped'],
      ['Tomato', 200, 'g', 'finely chopped'],
      ['Ginger', 10, 'g', 'finely chopped'],
      ['Garlic', 20, 'g', 'finely chopped'],
      ['Green chilli', 10, 'g', 'slit'],
      ['Ghee', 60, 'g', null],
      ['Cumin seeds', 6, 'g', null],
      ['Dry red chilli', 4, 'g', 'broken in half'],
      ['Asafoetida', 1, 'g', null],
      ['Kashmiri chilli powder', 5, 'g', null],
      ['Lemon', 1, 'pc', 'juiced'],
      ['Coriander leaves', 20, 'g', 'finely chopped'],
    ],
  },
  {
    code: 'IND-08',
    name: 'Beetroot halwa',
    course: 'dessert',
    pax: 10,
    minutes: 45,
    temperature: null,
    prep: 20,
    method: [
      '1. Heat 50 g ghee in a heavy kadhai and sauté the grated beetroot for 8 to 10 minutes until the raw smell goes.',
      '2. Add the milk and cook on medium heat, stirring, until it is absorbed, about 20 minutes.',
      '3. Add the sugar and cook until the mixture thickens and leaves the sides of the pan, 8 to 10 minutes.',
      '4. Add the khoya, the remaining ghee and the cardamom; cook for 3 minutes until glossy.',
      '5. Garnish with cashew nuts and almonds and serve 80 g per portion, warm.',
    ].join('\n'),
    lines: [
      ['Beetroot', 1000, 'g', 'peeled and finely grated'],
      ['Milk', 500, 'ml', null],
      ['Sugar', 200, 'g', null],
      ['Ghee', 80, 'g', null],
      ['Khoya', 100, 'g', 'crumbled'],
      ['Green cardamom', 2, 'g', 'seeds powdered'],
      ['Cashew nuts', 40, 'g', 'split and fried in ghee'],
      ['Almonds', 20, 'g', 'slivered'],
    ],
  },
  {
    code: 'IND-09',
    name: 'Kachumber salad',
    course: 'salad',
    pax: 10,
    minutes: null,
    temperature: null,
    prep: 20,
    method: [
      '1. Wash all the vegetables in potable water and keep them chilled.',
      '2. Cut to a uniform 5 mm dice and keep each vegetable separate on a chilled tray.',
      '3. Just before service, combine and add the lemon juice, salt, chaat masala and roasted cumin.',
      '4. Toss gently, garnish with coriander and serve 100 g per portion within 30 minutes so the vegetables stay crisp.',
    ].join('\n'),
    lines: [
      ['Cucumber', 400, 'g', 'peeled, deseeded and cut into 5 mm dice'],
      ['Tomato', 400, 'g', 'deseeded and cut into 5 mm dice'],
      ['Onion', 250, 'g', 'cut into 5 mm dice'],
      ['Green chilli', 5, 'g', 'deseeded and finely chopped'],
      ['Coriander leaves', 20, 'g', 'finely chopped'],
      ['Lemon', 2, 'pc', 'juiced'],
      ['Salt', 8, 'g', null],
      ['Chaat masala', 5, 'g', null],
      ['Cumin seeds', 3, 'g', 'dry-roasted and crushed'],
    ],
  },
  {
    code: 'IND-10',
    name: 'Boondi raita',
    course: 'raitha',
    pax: 10,
    minutes: null,
    temperature: null,
    prep: 15,
    method: [
      '1. Whisk the curd with the salt, sugar and half the roasted cumin until smooth; loosen with up to 100 ml chilled water if thick.',
      '2. Soak the boondi in warm water for 5 minutes and squeeze gently.',
      '3. Fold the boondi into the curd just before service so it keeps its shape.',
      '4. Garnish with the remaining cumin, chilli powder, mint and coriander; serve 100 g per portion, chilled below 5 °C.',
    ].join('\n'),
    lines: [
      ['Curd', 1000, 'g', 'chilled and whisked smooth'],
      ['Boondi', 150, 'g', null],
      ['Salt', 8, 'g', null],
      ['Sugar', 5, 'g', null],
      ['Cumin seeds', 4, 'g', 'dry-roasted and crushed'],
      ['Kashmiri chilli powder', 2, 'g', null],
      ['Mint leaves', 5, 'g', 'finely shredded'],
      ['Coriander leaves', 10, 'g', 'finely chopped'],
    ],
  },
  {
    code: 'IND-11',
    name: 'Gajar halwa',
    course: 'dessert',
    pax: 10,
    minutes: 60,
    temperature: null,
    prep: 20,
    method: [
      '1. Cook the grated carrot with the milk in a heavy-bottomed pan, stirring often, until the milk is fully reduced, 35 to 40 minutes.',
      '2. Add the ghee and sauté for 8 to 10 minutes until the carrot turns glossy and deep orange.',
      '3. Add the sugar and cook until the moisture it releases has evaporated, about 8 minutes.',
      '4. Add the khoya and cardamom, mix well and cook for 3 minutes.',
      '5. Fold in the cashew nuts and raisins, garnish with almonds and serve 80 g per portion, warm.',
    ].join('\n'),
    lines: [
      ['Carrot', 1200, 'g', 'peeled and finely grated'],
      ['Milk', 1000, 'ml', null],
      ['Sugar', 220, 'g', null],
      ['Ghee', 100, 'g', null],
      ['Khoya', 150, 'g', 'crumbled'],
      ['Green cardamom', 3, 'g', 'seeds powdered'],
      ['Cashew nuts', 40, 'g', 'chopped and fried in ghee'],
      ['Raisins', 30, 'g', 'fried in ghee'],
      ['Almonds', 30, 'g', 'slivered'],
    ],
  },
];

export interface DemoActivity {
  code: string;
  name: string;
  covers: number;
  prep: number | null;
  method: string;
  lines: readonly (readonly [string, number, string])[];
}

export const ACTIVITIES: readonly DemoActivity[] = [
  {
    code: 'SVC-01',
    name: 'Formal table setup',
    covers: 4,
    prep: 20,
    method: [
      '1. Check the table is clean, level and steady; lay the table cloth with the centre crease running down the middle and an even 30 cm (12 inch) drop on every side.',
      '2. Mark each cover 60 cm (24 inches) wide, centred on its chair; place the dinner plate in the centre, 1 inch from the table edge.',
      '3. Lay the dinner knife to the right of the plate, blade facing in, and the dinner fork to the left, tines up, both 1 inch from the table edge.',
      '4. Place the soup spoon to the right of the knife, and the dessert spoon horizontally above the plate with its handle to the right.',
      '5. Place the quarter plate to the left of the fork, its rim 1 inch from the table edge, and the water goblet 1 inch above the tip of the knife.',
      '6. Fold each napkin and place it in the centre of the cover; set the cruet set in the centre of the table.',
      '7. Check every cover from the host chair for alignment and polish, and replace anything chipped or smeared.',
    ].join('\n'),
    lines: [
      ['Table cloth', 1, 'pc'],
      ['Dinner plate', 4, 'pc'],
      ['Quarter plate', 4, 'pc'],
      ['Dinner knife', 4, 'pc'],
      ['Dinner fork', 4, 'pc'],
      ['Soup spoon', 4, 'pc'],
      ['Dessert spoon', 4, 'pc'],
      ['Water goblet', 4, 'pc'],
      ['Napkin', 4, 'pc'],
      ['Cruet set', 1, 'pc'],
    ],
  },
  {
    code: 'SVC-02',
    name: 'Napkin folding',
    covers: 4,
    prep: 10,
    method: [
      '1. Wash and dry your hands; work on a clean, dry side station with starched napkins 50 cm (20 inches) square.',
      '2. Check each napkin for stains, holes or frayed hems, and press out any creases.',
      "3. Bishop's mitre: fold in half to a rectangle; fold the top right corner down to the bottom centre and the bottom left corner up to the top centre; turn over and fold in half lengthways.",
      '4. Finish the mitre: tuck the right end into the left pleat, stand the napkin up, and tuck the remaining point in so it stands on its own.',
      '5. Fan fold: fold in half to a rectangle; pleat from one short end in 1 inch (2.5 cm) folds, leaving 10 cm flat; fold in half with the pleats outside and tuck the flat end under as a stand.',
      '6. Make four of each fold; place each in the centre of its cover, 1 inch from the table edge.',
      '7. Touch folded napkins as little as possible and never shake them open in front of a guest.',
    ].join('\n'),
    lines: [['Napkin', 8, 'pc']],
  },
  {
    code: 'SVC-03',
    name: 'Chair arrangement',
    covers: 4,
    prep: 10,
    method: [
      '1. Check each chair is clean, steady and free of loose joints or splinters; wipe the seat and back.',
      '2. Place one chair at the centre of each cover, facing the plate position.',
      '3. Set the front edge of each seat just touching the hanging table cloth, so the guest can sit without moving the chair.',
      '4. Keep the chairs square to the table and in line with each other, with covers 60 cm (24 inches) apart.',
      '5. Leave at least 45 cm (18 inches) behind each chair and a 1.2 m (4 ft) aisle between tables for service.',
      '6. Check the arrangement from the restaurant entrance and correct any chair out of line.',
    ].join('\n'),
    lines: [['Chair', 4, 'pc']],
  },
  {
    code: 'SVC-04',
    name: 'Glassware and cutlery placement',
    covers: 4,
    prep: 15,
    method: [
      '1. Polish the cutlery with a clean cloth and hot water, holding it by the handle only; polish goblets over steam, holding them by the stem.',
      '2. Carry cutlery on a service plate lined with a napkin, and goblets upright on a tray.',
      '3. Mark each cover 60 cm (24 inches) wide; lay the dinner knife on the right, blade in, and the dinner fork on the left, 23 cm (9 inches) apart, both 1 inch from the table edge.',
      '4. Place the soup spoon to the right of the knife, bowl up, its end in line with the knife.',
      '5. Place the dessert spoon horizontally above the cover, handle to the right.',
      '6. Place the water goblet upright, 1 inch above the tip of the knife.',
      '7. Sight along the table and correct any piece out of line with the others.',
    ].join('\n'),
    lines: [
      ['Dinner knife', 4, 'pc'],
      ['Dinner fork', 4, 'pc'],
      ['Soup spoon', 4, 'pc'],
      ['Dessert spoon', 4, 'pc'],
      ['Water goblet', 4, 'pc'],
    ],
  },
  {
    code: 'SVC-05',
    name: 'Table decoration',
    covers: 4,
    prep: 15,
    method: [
      '1. Lay the table cloth with the centre crease up and running along the table, with an even 30 cm (12 inch) drop all round.',
      '2. Choose a low centrepiece, no taller than 30 cm (12 inches), so guests can see each other across the table.',
      '3. Measure from both edges and place the centrepiece at the exact centre of the table.',
      '4. Use fresh, lightly scented flowers; trim the stems, change the water daily and remove loose petals and pollen.',
      '5. Keep the footprint within 20 cm (8 inches) so the cruet set and service still fit.',
      '6. Check from a seated guest’s eye level that the table looks balanced and the sightlines are clear.',
    ].join('\n'),
    lines: [
      ['Table cloth', 1, 'pc'],
      ['Centrepiece', 1, 'pc'],
    ],
  },
  {
    code: 'SVC-06',
    name: 'Food presentation and plating',
    covers: 4,
    prep: 20,
    method: [
      '1. Check the plates are clean and free of chips; warm dinner plates to about 60 °C for hot food and chill them for cold dishes.',
      '2. Plan the plate as a clock face: main item at 6 o’clock, rice or bread at 10, vegetables at 2, keeping a clear 1 inch rim.',
      '3. Portion with standard ladles and scoops as given on the recipe card.',
      '4. Place breads and accompaniments on the quarter plate, set to the left of the cover.',
      '5. Wipe each rim with a clean, damp cloth and garnish sparingly with edible parts of the dish.',
      '6. Serve within 2 minutes of plating, from the right, with the main item facing the guest.',
    ].join('\n'),
    lines: [
      ['Dinner plate', 4, 'pc'],
      ['Quarter plate', 4, 'pc'],
    ],
  },
];

export const PROGRAMME: {
  code: string;
  name: string;
  semesters: number;
  batch: { name: string; startYear: number; endsOn: string; semester: number };
  subjects: readonly (readonly [string, number, string])[];
} = {
  code: 'BHM',
  name: 'Bachelor of Hotel Management',
  semesters: 8,
  batch: { name: 'BHM 2025–29', startYear: 2025, endsOn: '2029-05-31', semester: 3 },
  subjects: [
    ['BHM301', 3, 'Food Production III'],
    ['BHM302', 3, 'Food and Beverage Service III'],
  ],
};

export const LABS: readonly string[] = [
  'Training Kitchen 1',
  'Bakery and Confectionery Lab',
  'Food and Beverage Service Lab',
];

/** [full name, email local part, subject code they teach] */
export const PROFESSORS: readonly (readonly [string, string, string])[] = [
  ['Anil Deshpande', 'anil.deshpande', 'BHM301'],
  ['Meera Iyer', 'meera.iyer', 'BHM302'],
];

/** [full name, date of birth YYYY-MM-DD] */
export const STUDENTS: readonly (readonly [string, string])[] = [
  ['Aarav Patil', '2005-09-14'],
  ['Ananya Deshmukh', '2006-02-03'],
  ['Rohit Sawant', '2005-11-22'],
  ['Sneha Joshi', '2006-05-17'],
  ['Arjun Nair', '2005-08-29'],
  ['Diya Menon', '2006-03-11'],
  ['Karthik Subramanian', '2005-12-07'],
  ['Priya Raghavan', '2006-07-19'],
  ['Vikram Reddy', '2006-01-25'],
  ['Harini Rao', '2006-09-02'],
  ['Rahul Sharma', '2005-10-16'],
  ['Ishita Verma', '2006-04-08'],
  ['Aditya Singh', '2005-07-23'],
  ['Simran Kaur', '2006-06-30'],
  ['Gurpreet Gill', '2005-12-28'],
  ['Riya Banerjee', '2006-08-12'],
  ['Sourav Das', '2006-10-21'],
  ['Ankita Mohanty', '2006-11-05'],
  ['Bikash Gogoi', '2005-07-09'],
  ['Meghna Shah', '2006-02-27'],
  ['Yash Patel', '2006-12-14'],
  ['Tanvi Fernandes', '2006-05-03'],
  // All adults in a second-year batch: no parent letters needed in the demo.
  ['Kabir Qureshi', '2007-01-18'],
  ['Nisha Lepcha', '2007-02-26'],
  ['Omkar Pawar', '2007-03-09'],
];

export interface DemoPractical {
  key: 'food' | 'service' | 'combined';
  subject: string;
  lab: string;
  days: number;
  time: string;
  items: readonly (readonly [string, number])[];
  held: boolean;
  absent: number;
}

export const PRACTICALS: readonly DemoPractical[] = [
  {
    key: 'food',
    subject: 'BHM301',
    lab: 'Training Kitchen 1',
    days: -10,
    time: '10:00',
    items: [
      ['IND-01', 3],
      ['IND-02', 3],
      ['IND-03', 3],
      ['IND-04', 3],
      ['IND-05', 3],
      ['IND-06', 3],
      ['IND-07', 3],
      ['IND-08', 3],
    ],
    held: true,
    absent: 4,
  },
  {
    key: 'service',
    subject: 'BHM302',
    lab: 'Food and Beverage Service Lab',
    days: -3,
    time: '11:00',
    items: [
      ['SVC-01', 6],
      ['SVC-02', 6],
      ['SVC-03', 6],
      ['SVC-04', 6],
    ],
    held: true,
    absent: 2,
  },
  {
    key: 'combined',
    subject: 'BHM302',
    lab: 'Food and Beverage Service Lab',
    // Within the stores' 7-day look ahead, so the demo shows the estimate (Phase 21).
    days: 5,
    time: '11:00',
    items: [
      ['IND-01', 2],
      ['IND-02', 2],
      ['IND-03', 2],
      ['IND-06', 2],
      ['IND-11', 2],
      ['SVC-01', 4],
      ['SVC-02', 3],
      ['SVC-06', 3],
    ],
    held: false,
    absent: 0,
  },
];

/** Professors' feedback lines: [for a dish, for an activity] */
export const FEEDBACK: { dish: readonly string[]; activity: readonly string[] } = {
  dish: [
    'Even knife work on the dice. Season a little earlier so the flavour carries through.',
    'Colour and consistency are right. Wipe the plate rim before it leaves the pass.',
    'The roux needed another minute; there is a raw flour taste at the finish.',
    'Well balanced masala. Fry it until the oil separates and the gravy will hold its gloss.',
    'Portion is about 30 g over the standard recipe; weigh it next time to keep the costing right.',
    'Clean station and good timing. Write your mise en place in the journal before you start.',
  ],
  activity: [
    'Cover spacing is even, but the goblets drift left; keep them 1 inch above the knife tip.',
    "Neat bishop's mitre. Press the folds firmer so it stands through the whole service.",
    'The cloth drop is uneven on one side; measure it before you lay the covers.',
    'Good teamwork and a calm pace. Hold cutlery by the handles only, never the blades.',
    'Chairs are well aligned. Leave a little more room behind them for the service aisle.',
    'Clean, balanced plating; turn the main item to face the guest at 6 o’clock.',
  ],
};
