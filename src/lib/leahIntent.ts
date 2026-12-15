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
