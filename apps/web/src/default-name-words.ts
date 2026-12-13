/*
 * The words a default name is made of (default-name.ts). Every one is from mutual help: the first
 * says what people do with a thing together or for each other, the second is a thing that helps.
 * "mended oar", "shared lantern", "handbuilt bridge". English, the same for every reader.
 *
 * The words speak of the thing and never of the person. A name falls by lot to an address that has
 * done nothing yet, so none praises ("kindly", "helpful", "gentle") and none vouches ("trusted",
 * "verified", "safe"): on a cheat it would be a medal. Nor is any a person or a relation
 * ("friend"), about money, food or clothing, or a word the app uses for something else (link,
 * key, pass, deliver, unlock, found).
 *
 * Left out for what they say in a pair, though fine alone: needle, rope, wreath, stretcher, oven
 * ("shared needle", "offered rope"); stool, swing, bicycle, pillow, buoy, berth (rude, or heard
 * as another word); parcel ("homemade parcel"); gift, ramp, seed, pool, wrapped, bonded (beside money they read
 * as an offer); words spelt differently on two sides of the
 * ocean (harbor, favor, neighborly); words one letter from another in the same list.
 *
 * Things are of two kinds, because what is done with them differs: a ladder is fetched, a bridge
 * is repainted, and "fetched bridge" is nobody's name. Each kind has first words of its own beside
 * the ones that suit both.
 *
 * The lists, their order included, are the name's format: a word changed, moved or added renames
 * people. From the day names are shown, a list that must change is a new tag in default-name.ts.
 */

const list = (words: string): readonly string[] => words.trim().split(/\s+/);

/** First words for any thing: had in common, met around, given or lent, put right. */
const ANY = list(`
  shared mutual reciprocal communal collective reunited joined twinned tandem kindred gathered assembled
  village harvest festive picnic potluck fireside homecoming singalong
  offered lent borrowed contributed volunteered bestowed heirloom spare
  cherished appreciated welcomed adorned festooned
  mended repaired patched restored renewed remade rescued salvaged sheltered steadied prepared
`);

/** First words for a thing one can carry to somebody. */
const BY_HAND = list(`
  handmade homemade housewarming keepsake ribboned inscribed handpicked campfire
  carried fetched retrieved packed unpacked propped fastened `);

/** First words for a thing that stands where people come to it, or takes a crew. */
const IN_PLACE = list(`
  handbuilt rebuilt repainted renovated revived reinforced bolstered braced
  midway roadside crossroads courtyard backyard
`);

/** Things one can carry to somebody: light, the way, a voice, shelter, tools, thanks. */
const PORTABLE = list(`
  lantern candle lamp nightlight flashlight headlamp
  ladder stepladder raft oar sail rudder anchor lifeline canoe kayak rowboat
  compass map atlas guidebook phrasebook dictionary almanac logbook textbook   bell doorbell whistle chime foghorn megaphone postcard letter telephone radio
  tent tarpaulin umbrella parasol blanket quilt hammock cushion armchair bench table
  toolbox toolkit toolbelt hammer mallet wrench workbench sawhorse wheelbarrow cart wagon trolley
  sled pulley wheel loom spindle spool thimble trowel broom bucket paintbrush pencil
  basket satchel knapsack backpack rucksack crate
  bouquet garland songbook guestbook storybook scrapbook sketchbook notebook bookmark bookshelf
  drum tambourine guitar harmonica
  puzzle chessboard mosaic tapestry chalkboard birdhouse birdfeeder
`);

/** Things that stand where people come to them, or take a crew. */
const STANDING = list(`
  beacon lighthouse lightship hearth lamppost streetlight porchlight
  bridge footbridge drawbridge ferry staircase gate door doorstep porch veranda archway   pier jetty dock boardwalk walkway footpath trail causeway viaduct aqueduct railing railway
  signpost guidepost milestone noticeboard mailbox switchboard telegraph
  boat lifeboat tugboat sailboat barge catamaran icebreaker boathouse boatyard mooring breakwater slipway
  hut cabin lodge inn cottage farmhouse guesthouse longhouse clubhouse treehouse greenhouse chalet
  yurt bungalow pavilion gazebo pergola awning canopy windbreak refuge waystation campsite terrace
  toolshed storehouse barn workshop smithy mill windmill watermill waterwheel granary pantry depot
  tractor caravan minibus
  mural playground seesaw bandstand library archive schoolhouse classroom garden trellis fountain plaza beehive
`);

/** The two kinds of things, each with every first word that suits it. */
export const KINDS: readonly { readonly first: readonly string[]; readonly things: readonly string[] }[] = [
  { first: [...ANY, ...BY_HAND], things: PORTABLE },
  { first: [...ANY, ...IN_PLACE], things: STANDING },
];
