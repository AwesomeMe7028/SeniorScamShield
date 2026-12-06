# Senior Scam Shield
1. `npm install`
2. `npm start` then open http://localhost:3000

Checks: messages, written call transcripts, links, and phone-number patterns. For international phone numbers, include the country calling code (for example, `+44`). This app checks text, not live audio.
Tests: open "How this checker works" on the page, or call GET /api/stats and POST /api/test.

All scam analysis runs locally. Message and link checks use local neural networks and rules; phone checks use local numbering-plan and area-code patterns. The app does not connect to Claude or another external AI service, and it does not fetch submitted links. Runtime analysis can work without internet access after dependencies and project data are installed.

Training data: `data/dataset.txt`, `data/extra.txt`, `data/sms_spam.csv`, `data/call_scam.txt`, and `data/call_legit.txt`. The message neural network trains locally at startup and tests against a seeded, held-out 20% from each data source and label. Spam examples can include unwanted marketing, so a warning is not proof of fraud.

Link model: the supplied `malicious_phish.csv` has 651,191 labeled URLs (`benign`, `phishing`, `malware`, and `defacement`). Train with `npm run train:links -- /path/to/malicious_phish.csv`. The script samples up to 30,000 examples per class, maps the three harmful labels to one class, holds out domain groups for evaluation, and writes model weights and metrics to `data/link_model.json`; it does not save raw dataset URLs. The current domain-held-out result is 86.9% accuracy, 91.2% precision, and 83.6% recall on 11,705 examples (53.7% majority-class baseline, at a 0.5 model threshold). The app combines the local neural-network score with URL rules and never opens submitted links. Because the model can give high scores to benign unfamiliar sites, its signal alone cannot raise a URL above the safe-score range; stronger warnings require corroborating URL rules. See “Run accuracy test” for metrics. Scores are pattern estimates, not calibrated real-world probabilities.

`data/phone_complaints.json` is a privacy-minimized aggregate from the supplied December 4, 2026 Do Not Call dataset: phone numbers, report counts, and complaint subjects only. Phone checks use `libphonenumber-js` to interpret international calling codes, country/region, number format, and numbering-plan type. For valid U.S. numbers, they can also show aggregated complaint counts and common report categories for the three-digit prefix; they never look up an exact number.

The phone risk score is an uncalibrated pattern indicator, not a probability of fraud. It adds modest caution for non-U.S. numbering regions, more for premium-rate formats or invalid/unreadable formats, and may add caution when enough prefix-level complaints include impersonation categories. Raw complaint totals alone do not raise the score. The dataset has no verified scam/legitimate labels or call-volume denominator, so counts are context only. A country code does not establish where a caller is located, a low score does not mean a number is safe, and caller ID can be spoofed.

The interface supports light and dark themes. It follows the device theme by default and remembers a manual selection in the browser.
