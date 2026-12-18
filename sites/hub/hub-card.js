// The consent card: what the visitor is asked before any desk is called. It sits in the runtime's
// conversation, in the same message list as the chat. It shows the whole sentence. The runtime's own
// card cuts the request text to 140 characters, so the hub draws its own card. Its class names
// are the hub's (hub-consent-*), so the runtime's card detection never mistakes one for the other.
// Text is written with textContent only, never as HTML.

/**
 * Show the card and wait for the visitor's answer.
 * @param {{deskLabel: string, deskOrigin: string, capability: string, sentence: string,
 *   reveals: {name: string, text: string, precision: string | null}[], withheld: {field: string, reason: string}[]}} view
 * @returns {Promise<"allow" | "decline">}
 */
export function askVisitor(view) {
  const host = document.querySelector("#hub-cards") || document.body;
  return new Promise((resolve) => {
    const card = el("div", "hub-consent");
    card.dataset.testid = "consent-card";
    card.dataset.desk = view.deskLabel;
    const title = el("div", "hub-consent-title", "Send this request to ");
    title.appendChild(el("b", null, view.deskLabel));
    title.appendChild(document.createTextNode("?"));
    card.appendChild(title);
    card.appendChild(el("div", "hub-consent-sub", `${view.deskOrigin} · ${view.capability}`));
    const sentence = el("div", "hub-consent-req", `“${view.sentence}”`);
    sentence.dataset.testid = "consent-sentence";
    card.appendChild(sentence);

    card.appendChild(el("div", "hub-consent-label", "The desk receives:"));
    const reveals = el("ul", "hub-consent-list");
    reveals.dataset.testid = "consent-reveals";
    for (const r of view.reveals) {
      const text = `${r.name}: ${r.text}${r.precision ? ` (${r.precision})` : ""}`;
      reveals.appendChild(el("li", null, text));
    }
    if (!view.reveals.length) reveals.appendChild(el("li", null, "Nothing about the household."));
    card.appendChild(reveals);

    card.appendChild(el("div", "hub-consent-label", "Kept on this device:"));
    const withheld = el("ul", "hub-consent-list");
    withheld.dataset.testid = "consent-withheld";
    for (const w of view.withheld) withheld.appendChild(el("li", null, `${w.field}: ${w.reason}`));
    card.appendChild(withheld);

    const actions = el("div", "hub-consent-actions");
    const allow = el("button", null, "Allow once");
    allow.type = "button";
    allow.dataset.testid = "consent-allow";
    const decline = el("button", "ghost", "Decline");
    decline.type = "button";
    decline.dataset.testid = "consent-decline";
    actions.append(allow, decline);
    card.appendChild(actions);
    host.appendChild(card);

    /** @param {"allow" | "decline"} choice */
    const decide = (choice) => {
      allow.disabled = true;
      decline.disabled = true;
      actions.replaceWith(el("div", "hub-consent-done", choice === "allow" ? "Allowed once" : "Declined"));
      card.dataset.decision = choice;
      resolve(choice);
    };
    allow.addEventListener("click", () => decide("allow"));
    decline.addEventListener("click", () => decide("decline"));
  });
}

/**
 * @param {string} tag
 * @param {string | null} className
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
