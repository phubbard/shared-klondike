/** Word list for challenge seeds. Plain, family-safe, easy to say aloud. */
const ADJ = [
  'amber', 'brisk', 'calm', 'cedar', 'cobalt', 'crisp', 'dusty', 'early', 'fuzzy', 'gentle',
  'golden', 'green', 'happy', 'hazel', 'honest', 'ivory', 'jolly', 'keen', 'lucky', 'maple',
  'merry', 'misty', 'noble', 'olive', 'plucky', 'quiet', 'rapid', 'rosy', 'rusty', 'sandy',
  'shiny', 'silver', 'sleepy', 'snowy', 'spry', 'sunny', 'swift', 'tidy', 'velvet', 'windy',
];
const NOUN = [
  'acorn', 'badger', 'bear', 'birch', 'canoe', 'comet', 'crow', 'deer', 'ember', 'falcon',
  'fern', 'fox', 'goose', 'harbor', 'heron', 'lantern', 'lark', 'lynx', 'marble', 'meadow',
  'moose', 'otter', 'owl', 'pebble', 'pine', 'quail', 'raven', 'river', 'robin', 'saddle',
  'salmon', 'sparrow', 'spruce', 'thistle', 'trout', 'walnut', 'wren', 'yarrow', 'zephyr', 'willow',
];

function pick<T>(arr: T[]): T {
  const r = crypto.getRandomValues(new Uint32Array(1))[0];
  return arr[r % arr.length];
}

/** e.g. "brisk-otter-47": about 1.6 million combinations. */
export function randomSeedWord(): string {
  const n = crypto.getRandomValues(new Uint8Array(1))[0] % 100;
  return `${pick(ADJ)}-${pick(NOUN)}-${n}`;
}
