import { describe, expect, it } from "vitest";
import { normalizeScenes, permittedAsset, roughCut, targetMontageSeconds, videoCredits, type VideoAsset } from "./videoStudio";

const image:VideoAsset={id:"commons-123",kind:"image",title:"Mountains",author:"Example author",url:"https://upload.wikimedia.org/wikipedia/commons/a/ab/Example.png",sourceUrl:"https://commons.wikimedia.org/wiki/File:Example.png",license:"CC BY-SA 2.5",licenseUrl:"https://creativecommons.org/licenses/by-sa/2.5/"};
describe("LEAH video timeline",()=>{
  it("caps the timeline at 300 seconds and preserves source offsets",()=>{
    const result=normalizeScenes([{id:"1",duration:290,start:5.2,asset:image},{id:"2",duration:20,start:-10},{id:"3",duration:20}]);
    expect(result.map(s=>[s.id,s.duration,s.start])).toEqual([["1",290,5.2],["2",10,0]]);
  });
  it("rejects private or arbitrary sources and non-derivative licenses",()=>{
    expect(permittedAsset(image)).toBe(true);
    expect(permittedAsset({...image,url:"https://upload.wikimedia.org.evil.test/wikipedia/commons/Example.png"})).toBe(false);
    expect(permittedAsset({...image,licenseUrl:"https://creativecommons.org/licenses/by-nd/4.0/"})).toBe(false);
    expect(permittedAsset({...image,sourceUrl:"https://commons.wikimedia.org/wiki/User:Example"})).toBe(false);
  });
  it("stores only a safe opaque upload reference",()=>{
    const input={id:"scene",duration:4,upload:{id:"b390c487-23f5-4871-a407-71430697ed46",name:"own.webm",bytes:"never saved"}};
    expect(normalizeScenes([input])[0].upload).toEqual({id:input.upload.id,name:"own.webm"});
    expect(normalizeScenes([{...input,upload:{...input.upload,id:"https://example.com"}}])).toEqual([]);
  });
  it("uses a duration from the brief and never exceeds 300 seconds", () => {
    expect(targetMontageSeconds("Bëj një video 2 minuta dhe 20 sekonda")).toBe(140);
    expect(targetMontageSeconds("7 minutes")).toBe(300);
    const scenes = roughCut(350, [image, { ...image, id: "v", kind: "video" }], ["Tiranë"]);
    expect(scenes.reduce((n, s) => n + s.duration, 0)).toBe(300);
    expect(scenes[1].duration).toBe(3);
    expect(scenes[0].caption).toBe("Tiranë");
    expect(roughCut(300, [{ ...image, kind: "video" }])[0].duration).toBe(3);
  });
  it("keeps credit details and lists each source once",()=>{
    const credits=videoCredits(normalizeScenes([{id:"1",duration:2,asset:image},{id:"2",duration:2,asset:image}]));
    expect(credits).toContain(image.licenseUrl);
    expect(credits).toContain(image.sourceUrl);
    expect(credits.match(/Example author/g)).toHaveLength(1);
  });
});
