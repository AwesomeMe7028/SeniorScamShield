const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { createReadStream } = require('fs');
const { HASH_SIZE, INPUT_SIZE, extractLinkFeatures, getDomainKey, hash } = require('./link-features');

const inputPath = process.argv[2];
if (!inputPath) throw new Error('Usage: npm run train:links -- /path/to/malicious_phish.csv');

const MAX_PER_CLASS = 30000;
const HIDDEN_SIZE = 16;
const EPOCHS = 6;
let seed = 20261205;
function random() {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
}
function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}
function parseCsvRow(line) {
  const fields = [];
  let field = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === ',') { fields.push(field); field = ''; }
    else field += char;
  }
  fields.push(field);
  return fields;
}
function reservoirAdd(reservoir, row, seen) {
  if (reservoir.length < MAX_PER_CLASS) reservoir.push(row);
  else {
    const index = Math.floor(random() * seen);
    if (index < MAX_PER_CLASS) reservoir[index] = row;
  }
}
function sigmoid(value) {
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, value))));
}
function forward(features, weightsInputHidden, biasHidden, weightsHiddenOutput, biasOutput) {
  const hidden = Float64Array.from(biasHidden);
  for (const [index, value] of features) {
    const weights = weightsInputHidden[index];
    for (let j = 0; j < HIDDEN_SIZE; j++) hidden[j] += value * weights[j];
  }
  for (let j = 0; j < HIDDEN_SIZE; j++) hidden[j] = sigmoid(hidden[j]);
  const probability = sigmoid(hidden.reduce((sum, value, j) => sum + value * weightsHiddenOutput[j], biasOutput));
  return { hidden, probability };
}
function evaluate(rows, weightsInputHidden, biasHidden, weightsHiddenOutput, biasOutput, threshold = 0.5) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (const row of rows) {
    const { probability } = forward(row.features, weightsInputHidden, biasHidden, weightsHiddenOutput, biasOutput);
    const predicted = probability >= threshold ? 1 : 0;
    if (predicted && row.label) tp++;
    else if (predicted) fp++;
    else if (row.label) fn++;
    else tn++;
  }
  const total = rows.length;
  return {
    accuracy: (tp + tn) / total,
    precision: tp / (tp + fp || 1),
    recall: tp / (tp + fn || 1),
    testSize: total,
    truePositive: tp,
    falsePositive: fp,
    trueNegative: tn,
    falseNegative: fn
  };
}

async function main() {
  const counts = { benign: 0, defacement: 0, phishing: 0, malware: 0 };
  const samples = { 0: [], 1: [] };
  let scannedRows = 0, header = true;
  const lines = readline.createInterface({ input: createReadStream(inputPath), crlfDelay: Infinity });
  for await (const line of lines) {
    if (header) { header = false; continue; }
    const fields = parseCsvRow(line);
    if (fields.length < 2) continue;
    const labelName = fields.pop().trim().toLowerCase();
    const url = fields.join(',').trim();
    if (!url || !Object.hasOwn(counts, labelName)) continue;
    counts[labelName]++;
    const label = labelName === 'benign' ? 0 : 1;
    const reservoir = samples[label];
    const seen = label === 0 ? counts.benign : counts.defacement + counts.phishing + counts.malware;
    reservoirAdd(reservoir, { url, label }, seen);
    scannedRows++;
    if (scannedRows % 100000 === 0) console.log(`Scanned ${scannedRows} labeled rows`);
  }

  if (!samples[0].length || !samples[1].length) throw new Error('The CSV must include benign and malicious URL labels.');
  const sampled = [...samples[0], ...samples[1]];
  const trainingRows = [], testRows = [];
  for (const row of sampled) {
    const target = hash(`heldout:${getDomainKey(row.url)}`) % 5 === 0;
    (target ? testRows : trainingRows).push({ ...row, features: extractLinkFeatures(row.url) });
  }
  const testCounts = testRows.reduce((result, row) => {
    result[row.label ? 'malicious' : 'benign']++;
    return result;
  }, { benign: 0, malicious: 0 });
  if (testCounts.benign < 100 || testCounts.malicious < 100) {
    throw new Error('Not enough examples in the domain-held-out test split; adjust the sampling seed or cap.');
  }

  const weightsInputHidden = Array.from({ length: INPUT_SIZE }, () =>
    Float64Array.from({ length: HIDDEN_SIZE }, () => (random() - 0.5) * 0.08));
  const biasHidden = new Float64Array(HIDDEN_SIZE);
  const weightsHiddenOutput = Float64Array.from({ length: HIDDEN_SIZE }, () => (random() - 0.5) * 0.08);
  let biasOutput = 0;
  const learningRate = 0.025, regularization = 0.00005;
  for (let epoch = 0; epoch < EPOCHS; epoch++) {
    shuffle(trainingRows);
    for (const row of trainingRows) {
      const { hidden, probability } = forward(row.features, weightsInputHidden, biasHidden, weightsHiddenOutput, biasOutput);
      const delta = probability - row.label;
      for (let j = 0; j < HIDDEN_SIZE; j++) {
        const hiddenDelta = delta * weightsHiddenOutput[j] * hidden[j] * (1 - hidden[j]);
        weightsHiddenOutput[j] -= learningRate * delta * hidden[j];
        for (const [index, value] of row.features) {
          weightsInputHidden[index][j] -= learningRate * (hiddenDelta * value + regularization * weightsInputHidden[index][j]);
        }
        biasHidden[j] -= learningRate * hiddenDelta;
      }
      biasOutput -= learningRate * delta;
    }
    console.log(`Completed training epoch ${epoch + 1}/${EPOCHS}`);
  }

  const metrics = evaluate(testRows, weightsInputHidden, biasHidden, weightsHiddenOutput, biasOutput);
  const thresholdMetrics = [0.5, 0.65, 0.75, 0.85, 0.95].map((threshold) => ({
    threshold,
    ...evaluate(testRows, weightsInputHidden, biasHidden, weightsHiddenOutput, biasOutput, threshold)
  }));
  const baselineAccuracy = Math.max(testCounts.benign, testCounts.malicious) / metrics.testSize;
  const model = {
    schemaVersion: 2,
    hashSize: HASH_SIZE,
    inputSize: INPUT_SIZE,
    hiddenSize: HIDDEN_SIZE,
    weightsInputHidden: weightsInputHidden.map((row) => Array.from(row)),
    biasHidden: Array.from(biasHidden),
    weightsHiddenOutput: Array.from(weightsHiddenOutput),
    biasOutput,
    metrics: { ...metrics, baselineAccuracy, thresholdMetrics },
    training: {
      datasetRows: scannedRows,
      datasetLabels: counts,
      samplePerClass: MAX_PER_CLASS,
      trainingSize: trainingRows.length,
      heldOutByDomainKey: true,
      epochs: EPOCHS,
      labelDefinition: 'benign versus phishing, malware, and defacement'
    }
  };
  const outputPath = path.join(__dirname, 'data', 'link_model.json');
  fs.writeFileSync(outputPath, JSON.stringify(model));
  console.log(JSON.stringify({ outputPath, training: model.training, metrics: model.metrics }, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
