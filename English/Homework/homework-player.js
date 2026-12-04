const root = document.getElementById("assignment");
const title = document.getElementById("title");
const course = document.body.dataset.course || "First Science";
const group = document.body.dataset.group || "science";
const selectedTrack = new URLSearchParams(location.search).get("subject");
const schoolExam = document.body.dataset.schoolExam;
const localize = (english, spanish) => schoolExam ? spanish : english;
const slug = schoolExam || new URLSearchParams(location.search).get("quiz");
const completedMessage = "YOU ALREADY COMPLETED THIS QUIZ";
const fullName = /^\p{L}+(?:[-'’]\p{L}+)*(?:\s+\p{L}+(?:[-'’]\p{L}+)*)+$/u;
const dateLabel = value => new Intl.DateTimeFormat("en-US", {
  weekday: "short", month: "short", day: "numeric", timeZone: "America/Guayaquil"
}).format(new Date(value));

function node(tag, content) {
  const element = document.createElement(tag);
  if (content) element.textContent = content;
  return element;
}

function showConfirmation(container, alreadySubmitted = false) {
  const message = node("p", alreadySubmitted ? completedMessage : localize("Submitted. Your answers are saved.", "Examen enviado. Tus respuestas se guardaron."));
  message.setAttribute("role", "status");
  container.replaceChildren(message);
}

async function load(nameError = "") {
  const response = await fetch("homework.json", { cache: "no-cache" });
  if (!response.ok) throw new Error("Couldn’t load the homework. Please refresh.");
  const { version, quizzes } = await response.json();
  root.replaceChildren();
  if (!slug) {
    title.textContent = course + " homework";
    const tracks = [...new Set(quizzes.map(quiz => quiz.track))];
    for (const track of tracks) {
      if (selectedTrack && selectedTrack !== track) continue;
      if (track) root.append(node("h2", track === "business" ? "Business English" : "English"));
      const list = node("ul");
      for (const quiz of quizzes.filter(quiz => quiz.track === track)) {
        const item = node("li");
        const link = node("a", quiz.title);
        link.className = "text-link";
        link.href = "?quiz=" + encodeURIComponent(quiz.slug);
        item.append(link, document.createTextNode(" · " + dateLabel(quiz.availableFrom) + "–" + dateLabel(quiz.dueAt)));
        list.append(item);
      }
      root.append(list);
    }
    return;
  }
  const quiz = quizzes.find(item => item.slug === slug);
  if (!quiz) throw new Error("That quiz link doesn’t match a homework assignment.");
  title.textContent = quiz.title;
  document.title = quiz.title + " · " + course;
  const quizText = (tag, text, file, label) => {
    const block = node(tag);
    if (!quiz.imageContent) {
      block.textContent = text;
      return block;
    }
    block.translate = false;
    const image = node("img");
    image.alt = label;
    image.style.maxWidth = "100%";
    image.style.height = "auto";
    image.style.verticalAlign = "middle";
    image.addEventListener("load", () => { image.width = Math.ceil(image.naturalWidth / 2); }, { once: true });
    image.src = "reading-images/" + quiz.slug + "/" + file + ".png";
    block.append(image);
    return block;
  };
  if (quiz.imageContent) title.replaceChildren(quizText("span", quiz.title, "title", "Worksheet title"));
  root.append(quizText("p", quiz.topic + (quiz.pages ? " · " + (quiz.book || "Personal Best B1") + " pp. " + quiz.pages : ""), "topic", "Lesson and book pages"));
  if (!schoolExam) root.append(node("p", "Due " + dateLabel(quiz.dueAt) + " at 11:59 p.m."));
  const storageKey = "ueplv-homework:" + version + ":" + slug;
  let draft = {};
  try { draft = JSON.parse(localStorage.getItem(storageKey)) || {}; } catch { /* Storage is optional. */ }
  const save = () => { try { localStorage.setItem(storageKey, JSON.stringify(draft)); } catch { /* Storage is optional. */ } };
  const cookieName = "ueplv-submitted-" + quiz.id;
  const hasCookie = document.cookie.split(";").some(value => value.trim() === cookieName + "=1");
  if (draft.receipt || hasCookie) {
    if (typeof draft.receipt === "object") {
      draft = { receipt: true, alreadySubmitted: Boolean(draft.receipt.alreadySubmitted) };
      save();
    }
    const confirmation = node("section");
    root.append(confirmation);
    showConfirmation(confirmation, true);
    return;
  }
  const now = Date.now();
  if (!schoolExam && (now < Date.parse(quiz.availableFrom) || now > Date.parse(quiz.dueAt) && !draft.pending)) {
    root.append(node("p", now < Date.parse(quiz.availableFrom) ? "Opens " + dateLabel(quiz.availableFrom) + "." : "This quiz is closed."));
    return;
  }

  const form = node("form");
  const started = Date.now();
  const nameLabel = node("label", localize("First and last name", "Nombres y apellidos"));
  const name = node("input");
  name.name = "student";
  name.className = "student-name";
  name.required = true;
  name.maxLength = 100;
  name.autocomplete = "name";
  name.setAttribute("aria-describedby", "homework-name-message");
  name.value = draft.student || "";
  nameLabel.append(name);
  const nameMessage = node("p", nameError || (schoolExam ? "Escribe tu nombre tal como aparece en Runachay." : "Use at least one first name and one last name from Runachay."));
  nameMessage.id = "homework-name-message";
  nameMessage.setAttribute("aria-live", "polite");
  if (nameError) name.setAttribute("aria-invalid", "true");
  form.append(nameLabel, nameMessage);
  const questions = node("div");
  questions.hidden = true;
  form.append(questions);
  if (!draft.pending) {
    let number = 0;
    for (const [sectionIndex, section] of quiz.sections.entries()) {
      if (section.id === "listening") {
        const audio = node("audio");
        audio.className = "practice-audio";
        audio.controls = true;
        audio.preload = "metadata";
        audio.src = "audio/" + quiz.slug + ".mp3";
        questions.append(node("h2", "Listen"), node("p", "Play it again if you need to."), audio);
      } else {
        questions.append(quizText("h2", section.title || "Quick practice", "section-" + sectionIndex, "Part " + (sectionIndex + 1)));
        if (section.stimulus) questions.append(quizText("p", section.stimulus, "passage-" + sectionIndex, "Reading passage"));
      }
      for (const question of section.questions) {
        const field = node("fieldset");
        field.className = "question-panel";
        number++;
        field.append(quizText("legend", number + ". " + question.prompt, "q-" + number, "Question " + number));
        const controls = node("div");
        controls.className = "question-controls";
        for (const [optionIndex, option] of question.options.entries()) {
          const label = node("label");
          label.className = "choice-row";
          const input = node("input");
          input.type = "radio";
          input.name = question.id;
          input.value = option;
          input.required = true;
          input.checked = draft.answers?.[question.id] === option;
          label.append(input, quizText("span", option, "q-" + number + "-a-" + optionIndex, "Option " + (optionIndex + 1)));
          controls.append(label);
        }
        field.append(controls);
        questions.append(field);
      }
    }
  }
  const button = node("button", draft.pending ? localize("Retry submission", "Volver a enviar") : localize("Submit quiz", "Enviar examen"));
  button.className = "button primary";
  button.disabled = !draft.pending;
  const status = node("p");
  status.setAttribute("role", "status");
  form.append(button, status);
  root.append(quizText("p", quiz.intro, "intro", "Worksheet instructions"), form);
  const nameHint = nameMessage.textContent;
  let checkedName = "";
  let nameCheckTimer;
  let nameCheckVersion = 0;
  function checkName() {
    if (draft.pending) return;
    clearTimeout(nameCheckTimer);
    const checkVersion = ++nameCheckVersion;
    const studentName = name.value.trim();
    checkedName = "";
    questions.hidden = true;
    button.disabled = true;
    nameMessage.textContent = nameHint;
    name.removeAttribute("aria-invalid");
    if (!fullName.test(studentName)) return;
    nameCheckTimer = setTimeout(async () => {
      nameMessage.textContent = localize("Checking your name…", "Verificando tu nombre…");
      try {
        const res = await fetch(window.UEPLV_SITE_CONFIG.API_BASE_URL + "/submit", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "check-name", examId: quiz.id, keyVersion: version, studentName })
        });
        const result = await res.json();
        if (checkVersion !== nameCheckVersion) return;
        if (res.status === 422 || result.alreadySubmitted) {
          nameMessage.textContent = result.alreadySubmitted ? completedMessage : result.error;
          name.setAttribute("aria-invalid", "true");
          return;
        }
        if (!res.ok || result.alreadySubmitted !== false) throw new Error();
        checkedName = studentName;
        questions.hidden = false;
        button.disabled = false;
        nameMessage.textContent = "";
      } catch {
        if (checkVersion !== nameCheckVersion) return;
        nameMessage.textContent = localize("Couldn’t check your name. Click the name field again to retry.", "No se pudo verificar tu nombre. Haz clic en el campo para reintentar.");
      }
    }, 400);
  }
  name.addEventListener("input", checkName);
  name.addEventListener("click", () => { if (!checkedName) checkName(); });
  if (name.value && !nameError) checkName();
  if (nameError) name.focus();
  form.addEventListener("input", () => {
    if (draft.pending) return;
    const values = new FormData(form);
    draft.student = name.value;
    values.delete("student");
    draft.answers = Object.fromEntries(values);
    save();
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (button.disabled) return;
    const student = name.value.trim();
    if (!draft.pending && student !== checkedName) return;
    if (!draft.pending) {
      const values = new FormData(form);
      values.delete("student");
      draft.student = student;
      draft.pending = {
        attemptId: crypto.randomUUID(), examId: quiz.id, keyVersion: version,
        studentName: student, group: schoolExam ? "" : quiz.group || group, answers: Object.fromEntries(values),
        durationSeconds: Math.min(86400, Math.round((Date.now() - started) / 1000))
      };
      save();
    }
    for (const input of form.querySelectorAll("input")) input.disabled = true;
    button.disabled = true;
    status.textContent = localize("Sending your answers…", "Enviando tus respuestas…");
    try {
      const res = await fetch(window.UEPLV_SITE_CONFIG.API_BASE_URL + "/submit", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft.pending)
      });
      const receipt = await res.json();
      if (res.status === 422) {
        delete draft.pending;
        save();
        await load(receipt.error || "Check your name in Runachay.");
        return;
      }
      if (!res.ok || receipt.attemptId !== draft.pending.attemptId) throw new Error(receipt.error || receipt.message || "Couldn’t confirm your submission.");
      draft = { receipt: true, alreadySubmitted: Boolean(receipt.alreadySubmitted) };
      save();
      const remaining = schoolExam ? 31536000 : Math.max(0, Math.ceil((Date.parse(quiz.dueAt) - Date.now()) / 1000));
      document.cookie = cookieName + "=1; Max-Age=" + remaining + "; Path=/English/Homework/; SameSite=Lax; Secure";
      showConfirmation(form, draft.alreadySubmitted);
    } catch (error) {
      status.textContent = error.message;
      button.textContent = localize("Retry submission", "Volver a enviar");
      button.disabled = false;
    }
  });
}
load().catch(error => { root.replaceChildren(node("p", error.message)); });
