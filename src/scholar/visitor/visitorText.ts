// The words of the visitor chat in English, Filipino and Bisaya. (The Filipino and Bisaya wording should be checked by a native speaker.)
import type { VisitorLang } from "./visitorApi";

const en = {
  open: "Chat with CEDO", title: "CEDO Chat", close: "Close chat", language: "Language",
  hello: "Hello! Ask a question about the CEDO scholarship. Choose a question below or type your own.",
  search: "Type your question", find: "Search", back: "Back", none: "We could not find an answer to that. You can send it to our staff.",
  results: "Answers that may help", all: "Common questions", other: "Other",
  staff: "Message CEDO staff", still: "Did not answer your question?",
  name: "Your name", mobile: "Mobile number", email: "Email address", contactHint: "Give at least one of the two, so staff can reach you.",
  message: "Your message", send: "Send", sending: "Sending…",
  consent: "I agree that CEDO keeps my name, contact and messages to answer me. They are deleted {months} months after the chat is closed.",
  sent: "Your message was sent. Staff reply here. Come back on this phone or computer to read it.",
  reply: "Write a reply", cedo: "CEDO staff", you: "You", resolved: "Staff marked this chat as resolved.", reopened: "This chat was opened again.",
  newChat: "Start a new chat", yourChat: "Your chat with staff", newReply: "New reply",
  openNow: "Staff are in the office now. Replies usually come {time}.", closedNow: "The office is closed now. Next office day: {next}. Replies usually come {time}.",
  private: "Do not send passwords here. Scholars with an account: sign in to see your own records.",
};
export type VisitorWord = keyof typeof en;

const fil: Record<VisitorWord, string> = {
  open: "Makipag-chat sa CEDO", title: "CEDO Chat", close: "Isara ang chat", language: "Wika",
  hello: "Kumusta! Magtanong tungkol sa CEDO scholarship. Pumili ng tanong sa ibaba o mag-type ng sarili mong tanong.",
  search: "I-type ang tanong mo", find: "Hanapin", back: "Bumalik", none: "Wala kaming nahanap na sagot diyan. Puwede mo itong ipadala sa aming staff.",
  results: "Mga sagot na maaaring makatulong", all: "Mga karaniwang tanong", other: "Iba pa",
  staff: "Mag-message sa CEDO staff", still: "Hindi nasagot ang tanong mo?",
  name: "Pangalan mo", mobile: "Mobile number", email: "Email address", contactHint: "Magbigay ng kahit isa, para makontak ka ng staff.",
  message: "Mensahe mo", send: "Ipadala", sending: "Ipinapadala…",
  consent: "Pumapayag ako na itago ng CEDO ang pangalan, contact at mga mensahe ko para masagot ako. Buburahin ang mga ito {months} buwan pagkasara ng chat.",
  sent: "Naipadala na ang mensahe mo. Dito sasagot ang staff. Bumalik gamit ang parehong phone o computer para mabasa.",
  reply: "Sumulat ng sagot", cedo: "CEDO staff", you: "Ikaw", resolved: "Minarkahan ng staff na tapos na ang chat na ito.", reopened: "Binuksan muli ang chat na ito.",
  newChat: "Magsimula ng bagong chat", yourChat: "Ang chat mo sa staff", newReply: "May bagong sagot",
  openNow: "Nasa opisina ang staff ngayon. Karaniwang sumasagot {time}.", closedNow: "Sarado ang opisina ngayon. Susunod na araw ng opisina: {next}. Karaniwang sumasagot {time}.",
  private: "Huwag magpadala ng password dito. Mga scholar na may account: mag-sign in para makita ang sariling records.",
};

const ceb: Record<VisitorWord, string> = {
  open: "Pakig-chat sa CEDO", title: "CEDO Chat", close: "Isira ang chat", language: "Pinulongan",
  hello: "Maayong adlaw! Pangutana bahin sa CEDO scholarship. Pagpili og pangutana sa ubos o i-type ang imong pangutana.",
  search: "I-type ang imong pangutana", find: "Pangitaa", back: "Balik", none: "Wala mi nakakita og tubag ana. Mahimo nimo kining ipadala sa among staff.",
  results: "Mga tubag nga tingali makatabang", all: "Kasagarang pangutana", other: "Uban pa",
  staff: "I-message ang CEDO staff", still: "Wala natubag ang imong pangutana?",
  name: "Imong ngalan", mobile: "Mobile number", email: "Email address", contactHint: "Paghatag bisan usa, aron makontak ka sa staff.",
  message: "Imong mensahe", send: "Ipadala", sending: "Gipadala…",
  consent: "Mouyon ko nga tipigan sa CEDO ang akong ngalan, contact ug mga mensahe aron matubag ko. Papason kini {months} ka bulan human masirado ang chat.",
  sent: "Napadala na ang imong mensahe. Dinhi motubag ang staff. Balik gamit ang samang phone o computer aron mabasa.",
  reply: "Pagsulat og tubag", cedo: "CEDO staff", you: "Ikaw", resolved: "Gimarkahan sa staff nga nahuman na kining chat.", reopened: "Giabli pag-usab kining chat.",
  newChat: "Sugdi ang bag-ong chat", yourChat: "Imong chat sa staff", newReply: "Adunay bag-ong tubag",
  openNow: "Naa sa opisina ang staff karon. Kasagaran motubag {time}.", closedNow: "Sirado ang opisina karon. Sunod nga adlaw sa opisina: {next}. Kasagaran motubag {time}.",
  private: "Ayaw pagpadala og password dinhi. Mga scholar nga adunay account: pag-sign in aron makita ang kaugalingong records.",
};

export const WORDS: Record<VisitorLang, Record<VisitorWord, string>> = { en, fil, ceb };
export const vt = (lang: VisitorLang, key: VisitorWord, vars: Record<string, string> = {}): string =>
  Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, v), WORDS[lang][key]);
