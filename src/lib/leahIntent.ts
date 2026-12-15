/**
 * LEAH's chat is text. When someone in text mode plainly asks it to make a video or an image,
 * the request goes to the generator instead of getting an answer that "I can't make videos".
 */
const MAKE = /(?<!\p{L})(krijo|krijoje|krijoni|b[eë]j|b[eë]je|b[eë]ni|gjenero|gjeneroje|prodho|prodhoje|make|create|generate|produce)(?!\p{L})/iu;
const VIDEO = /(?<!\p{L})(video|klip|reel|animacion)\p{L}*/iu;
const VOICE = /(?<!\p{L})(audio|audion|z[eë]r|z[eë]rin|z[eë]ri|voice|voiceover|narracion|narrim|lexo|lexoje|lexim)\p{L}*/iu;
const MALE = /(?<!\p{L})(mashkull|burr|male|man)\p{L}*/iu;
const FEMALE = /(?<!\p{L})(f[eë]mr|grua|female|woman)\p{L}*/iu;
const IMAGE = /(?<!\p{L})(imazh|image|foto|photo|ilustrim|illustration|picture)\p{L}*/iu;
// Questions about how to do it, or requests for the words around it, stay with the chat.
const ASKING = /^\s*(si|how|pse|why|çfarë|cfare|what|which|cili|cila)(?!\p{L})/iu;
const WORDS = /(?<!\p{L})(skenar|script|ide|ideas?|titull|title|p[eë]rshkrim|description|plan|strategji|tekst|caption|hashtag|rresht)\p{L}*/iu;

export type MediaIntent = "video" | "image" | "voice" | null;

/** The words to be spoken: inside quotes, or after a colon. Without them LEAH asks instead of reading the request aloud. */
export function spokenText(text: string): string | null {
  const quoted = /["“«„]([^"”»“]{2,3900})["”»“]/u.exec(text) ?? /:\s*([\s\S]{2,3900})$/u.exec(text);
  const spoken = quoted?.[1]?.trim();
  return spoken && spoken.length >= 2 ? spoken : null;
}

export function detectMediaIntent(text: string): MediaIntent {
  if (!MAKE.test(text) || ASKING.test(text) || WORDS.test(text)) return null;
  const video = VIDEO.exec(text)?.index ?? -1;
  const voice = VOICE.exec(text)?.index ?? -1;
  // What is being made comes first: "make the audio ... and join it to the video" is audio.
  if (voice >= 0 && (video < 0 || voice < video)) return spokenText(text) ? "voice" : null;
  if (video >= 0) return "video";
  if (IMAGE.test(text)) return "image";
  return null;
}

/** A male or female voice asked for in plain words; unspecified leaves the server default. */
export function detectVoice(text: string): "male" | "female" | undefined {
  if (MALE.test(text)) return "male";
  if (FEMALE.test(text)) return "female";
  return undefined;
}

const SITE = /(?<!\p{L})(faqe|faqen|faqja|website|web-?faqe|web\s*site|landing)\p{L}*/iu;
const WEBAPP = /(?<!\p{L})(web\s*app|webapp|aplikacion\s+web)\p{L}*/iu;
const APP = /(?<!\p{L})(app|aplikacion|aplikacionin)(?!\p{L})/iu;
const EDIT = /(?<!\p{L})(ndrysho|ndreq|rregullo|shto|hiq|fshi|z[eë]vend[eë]so|ktheje|b[eë]je|change|add|remove|update|fix|replace)\p{L}*/iu;
export type StudioIntent = "website" | "webapp" | "app" | null;

/** "Make me a page / web app / app" in chat builds a Studio draft that opens beside the chat. */
export function detectStudioIntent(text: string): StudioIntent {
  if (!MAKE.test(text) || ASKING.test(text)) return null;
  if (WEBAPP.test(text)) return "webapp";
  if (SITE.test(text)) return "website";
  if (APP.test(text)) return "app";
  return null;
}

/** With a Studio draft already open, "change / add / remove ..." revises that draft. */
export function detectStudioEdit(text: string): boolean {
  return EDIT.test(text) && !ASKING.test(text);
}

/**
 * "Who are you / what can you do" is answered by LEAH itself, from what LEAH really does, with no model call.
 * A model asked this drifts into describing Pulse AI's products, which is the job of AI Help.
 */
export function detectIdentityQuestion(text: string): boolean {
  const plain = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  if (!plain || plain.length > 90) return false;
  return /^(ti )?(kush je|kush jeni|cfare je|cfare jeni|cfare mund te (besh|bejsh)|cfare di te (besh|bejsh)|cfare ben ti|ne cfare ndihmon|what are you|who are you|what can you|what do you do)\b/.test(plain);
}
