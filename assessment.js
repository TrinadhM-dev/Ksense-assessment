require("dotenv").config();
const axios = require("axios");

const API_KEY = process.env.KSENSE_API_KEY;
const BASE_URL = "https://assessment.ksensetech.com/api";

const client = axios.create({
  baseURL: BASE_URL,
  headers: { "x-api-key": API_KEY }
});

async function safeRequest(fn, retries = 5) {
  for (let i = 0; i < retries; i++) {
    try {
      return await fn();
    } catch (err) {
      const status = err.response?.status;
      if (status === 429 || status === 500 || status === 503) {
        await new Promise(r => setTimeout(r, 500 * (i + 1)));
        continue;
      }
      throw err;
    }
  }
  throw new Error("Max retries reached");
}

async function fetchAllPatients() {
  let page = 1;
  let all = [];

  while (true) {
    const res = await safeRequest(() =>
      client.get(`/patients?page=${page}&limit=20`)
    );

    all.push(...res.data.data);

    if (!res.data.pagination.hasNext) break;
    page++;
  }

  return all;
}

function parseBloodPressure(bp) {
  if (!bp || typeof bp !== "string" || !bp.includes("/")) return null;

  const [sys, dia] = bp.split("/").map(v => parseInt(v.trim(), 10));

  if (isNaN(sys) || isNaN(dia)) return null;

  return { sys, dia };
}


function scoreBP(bp) {
  const parsed = parseBloodPressure(bp);
  if (!parsed) return 0;

  const { sys, dia } = parsed;

  if (sys < 120 && dia < 80) return 1;
  if (sys >= 120 && sys <= 129 && dia < 80) return 2;
  if ((sys >= 130 && sys <= 139) || (dia >= 80 && dia <= 89)) return 3;
  if (sys >= 140 || dia >= 90) return 4;

  return 0;
}

function scoreTemp(temp) {
  const t = parseFloat(temp);
  if (isNaN(t)) return 0;

  if (t <= 99.5) return 0;
  if (t >= 99.6 && t <= 100.9) return 1;
  if (t >= 101) return 2;

  return 0;
}


function scoreAge(age) {
  const a = parseInt(age, 10);
  if (isNaN(a)) return 0;

  if (a < 40) return 1;
  if (a >= 40 && a <= 65) return 1;
  if (a > 65) return 2;

  return 0;
}

function hasDataIssue(p) {
  const bp = parseBloodPressure(p.blood_pressure);
  const age = parseInt(p.age, 10);
  const temp = parseFloat(p.temperature);

  return (
    !bp ||
    isNaN(age) ||
    isNaN(temp)
  );
}

async function runAssessment() {
  console.log("Fetching patients...");
  const patients = await fetchAllPatients();

  const highRisk = [];
  const fever = [];
  const dataIssues = [];

  for (const p of patients) {
    const bpScore = scoreBP(p.blood_pressure);
    const tempScore = scoreTemp(p.temperature);
    const ageScore = scoreAge(p.age);

    const total = bpScore + tempScore + ageScore;

    if (total >= 4) highRisk.push(p.patient_id);
    if (!isNaN(parseFloat(p.temperature)) && parseFloat(p.temperature) >= 99.6)
      fever.push(p.patient_id);
    if (hasDataIssue(p)) dataIssues.push(p.patient_id);
  }

  const results = {
    high_risk_patients: highRisk,
    fever_patients: fever,
    data_quality_issues: dataIssues
  };

  console.log("Submitting results...");
  const res = await safeRequest(() =>
    client.post("/submit-assessment", results)
  );

  console.log("Assessment Response:");
  console.log(JSON.stringify(res.data, null, 2));
}

runAssessment().catch(err => console.error(err));