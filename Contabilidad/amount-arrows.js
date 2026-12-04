const fractionalInputs = 'input[type="number"][step]';

function adjust(input, direction) {
  if (input.matches(":disabled,[readonly]") || input.validity.badInput) return;
  const base = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : 0;
  const next = Number((base + direction).toFixed(12));
  const min = input.min === "" ? -Infinity : Number(input.min);
  const max = input.max === "" ? Infinity : Number(input.max);
  // Keep the existing precision and native form constraints.
  input.valueAsNumber = Math.max(min, Math.min(max, next));
  input.dispatchEvent(new Event("input", {bubbles:true}));
  input.dispatchEvent(new Event("change", {bubbles:true}));
}

function addArrows(input) {
  const step = Number(input.step);
  if (!(step > 0 && step < 1) || input.parentElement?.matches(".amount-spinner") || !input.isConnected) return;
  const wrapper = document.createElement("span");
  wrapper.className = "amount-spinner";
  input.before(wrapper);
  wrapper.append(input);
  for (const [direction, label] of [[1, "Aumentar una unidad"], [-1, "Disminuir una unidad"]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.tabIndex = -1;
    button.className = direction === 1 ? "amount-up" : "amount-down";
    button.setAttribute("aria-label", label);
    button.addEventListener("click", event => {
      event.preventDefault();
      adjust(input, direction);
      input.focus({preventScroll:true});
    });
    wrapper.append(button);
  }
}

new MutationObserver(changes => {
  for (const {addedNodes} of changes) for (const node of addedNodes) {
    if (!(node instanceof Element)) continue;
    if (node.matches(fractionalInputs)) addArrows(node);
    else node.querySelectorAll(fractionalInputs).forEach(addArrows);
  }
}).observe(document.body, {childList:true, subtree:true});

document.addEventListener("keydown", event => {
  if (!event.target.matches(".amount-spinner > input") || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  adjust(event.target, event.key === "ArrowUp" ? 1 : -1);
});
