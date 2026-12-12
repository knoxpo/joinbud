# Foundation performance evidence

The 30 paired rounds below used committed inputs at `cf09d9b47b8c04ba18393517e64f225ce2a3b273`. Both the input and built-artifact hashes matched at completion. The test ran on a 32 GiB Apple M1 Max on AC power using Bun 1.4.5, Chrome 159.0.8154.59 and production React 19.3.1. It verified 480 browser traces, 360 HTTP batches (13,320 personalized pages) and 60 separate post-shell disconnects. [Raw observations and checksums](integrated.json) and [workload definitions](../integration/README.md)

Median wall time in milliseconds across 30 measurements per column follows. Browser rows time the checked interaction trace. SSR rows time the whole concurrent batch. Browser cold/warm is a first mount and repeat after disposal in the same page. SSR cold/warm is the first and second batch against a fresh listener.

| Workload                                               | React cold | Joinbud cold | React warm | Joinbud warm |
| ------------------------------------------------------ | ---------: | -----------: | ---------: | -----------: |
| Route navigation, six accepted changes and six denials |       2.10 |         4.20 |       0.65 |         1.40 |
| Invoice, 10 quantity fields                            |       9.35 |        11.10 |       1.00 |         1.30 |
| Invoice, 100 quantity fields                           |      12.50 |        15.05 |       3.40 |         4.60 |
| Invoice, 1,000 quantity fields                         |       4.60 |        24.90 |       1.70 |        18.45 |
| SSR, 1 request                                         |       4.12 |         4.49 |       2.47 |         2.58 |
| SSR, 10 concurrent requests                            |       4.47 |         4.59 |       3.03 |         3.12 |
| SSR, 100 concurrent requests                           |      13.07 |        13.67 |       8.92 |         9.28 |

Median post-shell disconnect-to-cleanup time was 0.128 ms in the React control and 0.135 ms with Joinbud. The largest difference in these tested traces was the 1,000-field validation/edit workload. Both runs evaluated the same validator twice, first rejecting zero and then accepting the corrected sum. The report contains per-run mount, trace and release measurements, quartiles, descriptive p95 values and separate per-request header/finish samples. These samples cover a synthetic local workload under an active desktop session. The CPU, OS caches and surrounding hardware were not reset between pairs.
