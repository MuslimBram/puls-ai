/**
 * LEAH's chat is text. When someone in text mode plainly asks it to make a video or an image,
 * the request goes to the generator instead of getting an answer that "I can't make videos".
 */
const MAKE = /(?<!\p{L})(krijo|krijoje|krijoni|b[eë]j|b[eë]je|b[eë]ni|gjenero|gjeneroje|prodho|prodhoje|make|create|generate|produce)(?!\p{L})/iu;
const VIDEO = /(?<!\p{L})(video|klip|reel|animacion)\p{L}*/iu;
const IMAGE = /(?<!\p{L})(imazh|image|foto|photo|ilustrim|illustration|picture)\p{L}*/iu;
// Questions about how to do it, or requests for the words around it, stay with the chat.
const ASKING = /^\s*(si|how|pse|why|çfarë|cfare|what|which|cili|cila)(?!\p{L})/iu;
const WORDS = /(?<!\p{L})(skenar|script|ide|ideas?|titull|title|p[eë]rshkrim|description|plan|strategji|tekst|caption|hashtag|rresht)\p{L}*/iu;

export type MediaIntent = "video" | "image" | null;

export function detectMediaIntent(text: string): MediaIntent {
  if (!MAKE.test(text) || ASKING.test(text) || WORDS.test(text)) return null;
  if (VIDEO.test(text)) return "video";
  if (IMAGE.test(text)) return "image";
  return null;
}
