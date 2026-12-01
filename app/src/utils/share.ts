// What another app shared (Web Share Target): Android often puts the link inside `text`
// ("Regarde ça https://youtu.be/…"), so the first URL is taken out of it.

const URL_IN_TEXT = /https?:\/\/[^\s<>"]+/;

export const readShared = (input: { title?: string | null; text?: string | null; url?: string | null }) => {
  let url = input.url?.trim() || "";
  let text = input.text?.trim() || "";
  if (!url) {
    const match = URL_IN_TEXT.exec(text);
    if (match) {
      url = match[0].replace(/[.,;:!?)]+$/, "");
      text = text.replace(url, "").replace(/\s{2,}/g, " ").trim();
    }
  } else if (text === url) {
    text = "";
  }
  const title = input.title?.trim() || "";
  return { url, text: text === title ? "" : text, title };
};
