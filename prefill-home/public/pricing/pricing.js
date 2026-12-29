const buttons = document.querySelectorAll("[data-period]");
buttons.forEach(button => button.addEventListener("click", () => {
  const period = button.dataset.period;
  document.querySelectorAll("a[data-plan]").forEach(link => {
    const url = new URL(link.href);
    url.searchParams.set("period", period);
    link.href = url.pathname + url.search;
  });
  buttons.forEach(item => item.setAttribute("aria-pressed", String(item === button)));
  document.querySelectorAll("[data-month][data-year]").forEach(price => { price.textContent = price.dataset[period]; });
  document.querySelectorAll(".period-label").forEach(label => { label.textContent = "/ " + period; });
}));
