const fs = require('fs');
const path = require('path');
const { INPUT_SIZE, extractLinkFeatures } = require('./link-features');

const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'link_model.json'), 'utf8'));
if (model.inputSize !== INPUT_SIZE || model.schemaVersion !== 2) {
  throw new Error('The saved link model does not match the current feature schema. Retrain it with npm run train:links.');
}

const sigmoid = (value) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, value))));

function predictProbability(raw) {
  const hidden = Float64Array.from(model.biasHidden);
  for (const [index, value] of extractLinkFeatures(raw)) {
    const weights = model.weightsInputHidden[index];
    for (let j = 0; j < model.hiddenSize; j++) hidden[j] += value * weights[j];
  }
  for (let j = 0; j < model.hiddenSize; j++) hidden[j] = sigmoid(hidden[j]);
  return sigmoid(hidden.reduce((sum, value, j) => sum + value * model.weightsHiddenOutput[j], model.biasOutput));
}

function predictScore(raw) {
  return Math.round(predictProbability(raw) * 100);
}

module.exports = { predictProbability, predictScore, metrics: model.metrics, training: model.training };
