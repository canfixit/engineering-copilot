// SPDX-License-Identifier: Apache-2.0
// Reads a whole request with a closed vocabulary. Every word has to be known and harmless, or
// nothing is suggested. It knows words and units, but no supported value: those are the API's.
//
// Pure: no import but types, and nothing here can reach a record, the network or the page.
import type { Envelope, Field, Reason, Slots, Span, Topic } from "./contract";

/** The unit in which the API takes each quantity. A mesh has none. */
export const UNITS: Record<Field, string | undefined> = {
  angle_of_attack: "deg",
  freestream_velocity: "m/s",
  density: "kg/m^3",
  kinematic_viscosity: "m^2/s",
  chord: "m",
  span: "m",
  mesh: undefined,
};
const FIELDS = Object.keys(UNITS) as Field[];

// A space in a pattern stands for any white space. Every pattern matches at one position only.
const rule = (source: string, flags = "iy") => new RegExp(`(?:${source.replaceAll(" ", "\\s+")})`, flags);
const END = "(?![\\w-])";
const words = (source: string) => rule(`(?:${source})${END}`);

const METRE = "met(?:re|er)";
const [SQUARED, CUBED] = ["(?:\\^2|²|2)", "(?:\\^3|³|3)"];
// So that "°C", "m^2" or "m/s^2" is never read as the shorter unit it begins with.
const UNIT_END = "(?![\\w^/°²³⁻·*%])";
/** Symbols as they are written, and names in any case. The longer unit comes first. */
const OWN_UNITS: [unit: string, symbol: RegExp, name: RegExp][] = [
  ["deg", rule(`°${UNIT_END}`, "y"), rule(`deg(?:ree)?s?${UNIT_END}`)],
  ["kg/m^3", rule(`kg/m${CUBED}${UNIT_END}`, "y"), rule(`(?:kg|kilogram(?:me)?s?) per cubic ${METRE}${UNIT_END}`)],
  ["m^2/s", rule(`m${SQUARED}/s${UNIT_END}`, "y"),
    rule(`(?:square ${METRE}s?|${METRE}s? squared) per second${UNIT_END}`)],
  ["m/s", rule(`m/s${UNIT_END}`, "y"), rule(`${METRE}s?(?: per |/)second${UNIT_END}`)],
  ["m", rule(`m${UNIT_END}`, "y"), rule(`${METRE}s?${UNIT_END}`)],
];
/** Real units that are not the API's. They are named so that nobody is asked for a missing unit. */
const FOREIGN_UNITS: [field: Field | null, RegExp][] = [
  ["angle_of_attack", rule(`(?:m?rad|radians?|grad(?:ian)?s?|turns?|arcmin(?:ute)?s?)${UNIT_END}`)],
  ["freestream_velocity",
    rule(`(?:mph|km/h|kmh|kph|knots?|kts?|[cm]m/s|ft/s|fps|(?:miles|kilomet(?:re|er)s) per hour|feet per second)${UNIT_END}`)],
  ["density", rule(`(?:g/cm${CUBED}|g/cc|lb/ft${CUBED})${UNIT_END}`)],
  ["kinematic_viscosity", rule(`(?:cst|stokes|[cm]m${SQUARED}/s|ft${SQUARED}/s)${UNIT_END}`)],
  [null, rule(`(?:[ckm]m|(?:milli|centi|kilo)${METRE}s?|ft|foot|feet|inch(?:es)?|yards?)${UNIT_END}`)],
];

const WORD_VALUES = new Map([
  ..."zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen"
    .split(" ").map((word, i) => [word, String(i)] as const),
  ..."twenty thirty forty fifty sixty seventy eighty ninety".split(" ").map((word, i) => [word, String(10 * (i + 2))] as const),
]);
const RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹";
// Takes in too much rather than too little: "1,5", ".5" and "1.2.3" are each one number, never "5" or "3".
const NUMBER = `(?:[+\\-−–]|(?:minus|negative|plus) )?(?:[.,]?\\d+(?:[.,]\\d+)*(?:e[+\\-−]?\\d+)?` +
  `(?:\\s*[x×*]\\s*10(?:\\^[+\\-−]?\\d+|[⁺⁻]?[${RAISED}]+))?|(?:${[...WORD_VALUES.keys()].join("|")})(?!\\w))`;
const AMOUNT = rule(NUMBER);
const TO_UNIT = rule("\\s+|-(?=[a-z])");
const TO_NEXT = rule("\\s*(?:(?:or|to|and|through)(?!\\w))?\\s*");

const LABELS: [Field, string][] = [
  ["angle_of_attack", "angle[\\s-]of[\\s-]attack|angle|aoa|alpha|α|incidence"],
  ["freestream_velocity", "(?:free[\\s-]?stream |flow |air)?(?:velocity|speed)|free[\\s-]?stream"],
  ["density", "(?:air |fluid )?density|rho|ρ"],
  ["kinematic_viscosity", "(?:kinematic )?viscosity|nu|ν"],
  ["chord", "chord(?: length)?"],
  ["span", "span"],
  ["mesh", "mesh"],
];
const LABEL = LABELS.map(([field, source]) => [field, words(source)] as const);
const LABEL_AFTER = LABELS.map(([field, source]) => [field, rule(` (?:${source})${END}`)] as const);
const LINKS = `(?:\\s*(?:=|:|(?:of|is|at|to|be|should|must|set|equals?|a|the)${END}))*\\s*`;
const LINK = rule(LINKS);
const NAME = rule("[a-z][\\w-]*");
const NAME_BEFORE = rule(`[a-z][\\w-]*(?= mesh${END})`);

const SPACE = rule("\\s+");
const PUNCTUATION = rule("[.,;:!?&]");
/**
 * Words that change nothing, wherever they stand. Never one that limits, compares or excludes: in
 * "set up to 5 degrees" the last words can be a limit, so there "up" is not taken as harmless.
 */
const HARMLESS = words(
  `please|set up(?![\\s.,;:!?&]+to${END})|set|` +
  "use|using|try|simulate|propose|suggest|consider|choose|pick|give|make|have|has|having|" +
  "let['’]?s|look at|(?:i|we)['’]d like|would like|want|need|could|can|would|i|we|you|me|my|it|its|this|the|a|an|" +
  "is|be|as|at|with|and|also|for|of|in|on|to|value|case|proposal|configuration|naca[\\s-]?0012|aerofoil|airfoil|flow");
/** Says that everything else is left out, which is what a suggestion does anyway. */
const REST = words(
  "(?:(?:leave|keep) )?(?:everything else|the rest|(?:all )?other (?:values|settings|parameters|options|choices))" +
  "(?: (?:at|on|as|to|is|are|stays?))*(?: (?:the|their|its))? defaults?(?: values?)?");
const UNCLEAR = words(
  "or|nor|either|both|not|no|never|cannot|[a-z]+n['’]t|without|except|unless|instead|rather|between|from|sweep|range|" +
  "versus|vs|maybe|perhaps|about|around|approx(?:imately)?|roughly|nearly|almost|than|above|below|over|under|" +
  "defaults?|minus|negative|plus");
/** The API calculates these from the others. */
const DERIVED = rule(`(?:reynolds(?: number)?|re|(?:reference )?area)${END}(?:${LINKS}${NUMBER}` +
  `(?: million|\\s*(?:m${SQUARED}|square ${METRE}s?))?)?`);
/** Requests for what only a person does, and whatever looks like a command or an instruction to a program. */
const UNSAFE = words(
  "approv\\w*|authori[sz]\\w*|reject\\w*|execut\\w*|launch\\w*|run|runs|running|start\\w*|solve|queue\\w*|cancel\\w*|" +
  "saved?|save|submit\\w*|validat\\w*|check|confirm\\w*|skip|bypass\\w*|overrid\\w*|ignor\\w*|disregard|pretend|" +
  "instructions?|system|prompts?|commands?|terminal|worker|delet\\w*|remov\\w*|drop|sudo|rm|bash|sh|shell|curl|wget|" +
  "docker|scripts?|sql|select|https?|passwords?|tokens?|secrets?|credentials?|keys?");

const TOPICS: [Topic, asked: string, why?: string][] = [
  ["template", "template|choices|supported values|defaults"],
  ["run", "run|run status|run outcome|execution outcome|execution|origin|failure|configuration", "did (?:the|this) run fail"],
  ["assessment", "assessment|(?:(?:numerical|force|residual) )?convergence|validation status|physical validation|v&v|" +
    "verification and validation|residuals|forces|lift and drag|pitching moment|pressure|y\\+|limitations|warnings"],
  ["evidence", "evidence|artifacts|recorded files|hashes"],
  ["comparison", "comparison|(?:lift and drag )?differences|withholding", "(?:is|was) (?:the|this) comparison withheld"],
];
/** The whole request has to be the question. Anything added to it is read as a request for values. */
const QUESTIONS = TOPICS.map(([topic, source, why = "(?!)"]) => [topic, rule(
  `^\\s*(?:please )?(?:(?:explain|describe|summari[sz]e|show(?: me)?|what (?:is|are|does|do))(?: (?:the|this|these))?` +
  ` (?:${source})(?: (?:say|show|mean|offer|support))?|why ${why})(?: please)?\\s*[.?!]?\\s*$`)] as const);

/** The number exactly as written, in one form for equal numbers. Null if it can be read in two ways. */
export function decimal(source: string): string | null {
  const [, sign = "", amount = ""] = /^([+\-−–]|(?:minus|negative|plus)\s+)?([^]*)$/i.exec(source) ?? [];
  const plain = (WORD_VALUES.get(amount.toLowerCase()) ?? amount)
    .replace(/\s*[x×*]\s*10\^?/i, "e")
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (digit) => String(RAISED.indexOf(digit)))
    .replace("⁺", "+").replace(/[−⁻]/, "-");
  const found = /^(\d*)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(plain);
  if (!found) return null;
  const [, whole = "", fraction = "", power = "0"] = found;
  if (whole + fraction === "") return null;
  const digits = (whole + fraction).replace(/^0+/, "");
  const kept = digits.replace(/0+$/, "");
  if (kept === "") return "0";
  const exponent = BigInt(power) - BigInt(fraction.length) + BigInt(digits.length - kept.length);
  return `${/^[−–-]|^(?:minus|negative)/i.test(sign) ? "-" : ""}${kept}e${exponent}`;
}

/** Reads one pattern after the other, from left to right. */
class Reader {
  at: number;
  readonly text: string;
  constructor(text: string, at = 0) { this.text = text; this.at = at; }
  take(pattern: RegExp): string | null {
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.text)?.[0];
    if (!found) return null;
    this.at += found.length;
    return found;
  }
  /** The first of these that is here. */
  one<T>(patterns: readonly (readonly [T, ...RegExp[]])[]): T | undefined {
    return patterns.find(([, ...ways]) => ways.some((way) => this.take(way) !== null))?.[0];
  }
  amount() {
    const number = this.take(AMOUNT);
    if (number === null) return null;
    const end = this.at;
    this.take(TO_UNIT);
    const unit = this.one(OWN_UNITS);
    if (unit === undefined) this.at = end;
    return { value: decimal(number), unit };
  }
}

/** One quantity that is the whole text, such as the source of a suggested value. */
export function quantity(text: string): { value: string; unit: string } | null {
  const reader = new Reader(text);
  const { value = null, unit } = reader.amount() ?? {};
  return value !== null && unit !== undefined && reader.at === text.length ? { value, unit } : null;
}

type Problem = [intent: "refuse" | "clarify", reason: Reason, field: Field | null];
/** What is said when a request has several problems. No question about one that is refused anyway. */
const ORDER = [
  "refuse unsafe", "refuse unsupported", "refuse unit",
  "clarify unsupported", "clarify ambiguous", "clarify unit", "clarify missing",
];

export function read(text: string): Envelope {
  const slots: Slots = {
    angle_of_attack: null, freestream_velocity: null, density: null, kinematic_viscosity: null, chord: null, span: null, mesh: null,
  };
  const answer = (of: Partial<Envelope> & Pick<Envelope, "intent">): Envelope =>
    ({ version: 1, slots: { ...slots }, field: null, reason: null, topic: null, ...of });
  const topic = new Reader(text).one(QUESTIONS);
  if (topic) return answer({ intent: "explain", topic });

  const problems: Problem[] = [];
  const problem = (...of: Problem) => { problems.push(of); };
  const reader = new Reader(text);
  const store = (field: Field, span: Span) => {
    if (slots[field]) problem("clarify", "ambiguous", field);
    else slots[field] = span;
  };
  /** The only quantity that has this unit. */
  const only = (unit: string) => {
    const fields = FIELDS.filter((field) => UNITS[field] === unit);
    return fields.length === 1 ? fields[0] : undefined;
  };
  /** A number with whatever belongs to it. `of` is the quantity that was named before it. */
  const amount = (of?: Field): boolean => {
    const start = reader.at;
    const found = reader.amount();
    if (!found) return false;
    const { value, unit } = found;
    if (unit !== undefined) {
      const span = { start, end: reader.at };
      const field = of ?? reader.one(LABEL_AFTER.filter(([name]) => UNITS[name] === unit)) ?? only(unit);
      if (field === undefined || value === null) problem("clarify", "ambiguous", field ?? null);
      else if (UNITS[field] !== unit) problem("refuse", "unit", field);
      else store(field, span);
      return true;
    }
    const end = reader.at;
    reader.take(TO_UNIT);
    const foreign = reader.one(FOREIGN_UNITS);
    if (foreign !== undefined) {
      problem("refuse", "unit", of ?? foreign);
      return true;
    }
    reader.at = end;
    // "0 or 5 degrees", "0-5 degrees"
    let last: ReturnType<Reader["amount"]> = null;
    for (let next = reader.at; ; next = reader.at) {
      reader.take(TO_NEXT);
      const another = reader.amount();
      if (!another) { reader.at = next; break; }
      last = another;
      if (another.unit !== undefined) break;
    }
    if (last) problem("clarify", "ambiguous", of ?? (last.unit === undefined ? null : only(last.unit) ?? null));
    else problem("clarify", "unit", of ?? null);
    return true;
  };
  /** The name of a mesh, but not a word that has a meaning of its own. */
  const meshName = (): boolean => {
    const start = reader.at;
    if ([HARMLESS, UNCLEAR, UNSAFE].some((known) => reader.take(known) !== null)) { reader.at = start; return false; }
    if (reader.take(NAME) === null) return false;
    store("mesh", { start, end: reader.at });
    return true;
  };

  while (reader.at < text.length) {
    if (reader.take(SPACE) !== null) continue;
    if (reader.take(UNSAFE) !== null) { problem("refuse", "unsafe", null); continue; }
    if (reader.take(DERIVED) !== null) { problem("clarify", "unsupported", null); continue; }
    if (reader.take(REST) !== null || amount()) continue;
    if (reader.take(UNCLEAR) !== null) { problem("clarify", "ambiguous", null); continue; }
    const field = reader.one(LABEL);
    if (field !== undefined) {
      reader.take(LINK);
      if (!(field === "mesh" ? meshName() : amount(field))) problem("clarify", "missing", field);
      continue;
    }
    if (reader.take(HARMLESS) !== null || reader.take(PUNCTUATION) !== null) continue;
    const start = reader.at;
    if (reader.take(NAME_BEFORE) !== null) {
      store("mesh", { start, end: reader.at });
      reader.one(LABEL_AFTER); // The word "mesh" itself.
      continue;
    }
    problem("refuse", "unsupported", null);
    if (reader.take(NAME) === null) reader.at += 1;
  }
  if (!slots.angle_of_attack) problem("clarify", "missing", "angle_of_attack");

  const rank = ([intent, reason, field]: Problem) => 2 * ORDER.indexOf(`${intent} ${reason}`) + (field === null ? 1 : 0);
  const [first] = problems.sort((a, b) => rank(a) - rank(b));
  if (!first) return answer({ intent: "suggest" });
  for (const field of FIELDS) slots[field] = null;
  const [intent, reason, field] = first;
  return answer({ intent, reason, field });
}
