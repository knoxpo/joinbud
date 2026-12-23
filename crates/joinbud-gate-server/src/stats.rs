//! Compares the groups of an experiment. The formulas are those for large samples, which the
//! smallest number of people below makes acceptable.

/// People of a group, and events of a metric that counts whom it happened to, before anything is
/// compared.
const PEOPLE: u64 = 50;
const CONVERSIONS: f64 = 5.0;
/// The normal distribution has 95 % of its area within this many standard deviations.
const WIDTH: f64 = 1.959_963_984_540_054;

/// One group and one metric.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Sample {
    pub people: u64,
    pub mean: f64,
    pub variance: f64,
}

impl Sample {
    /// From the values of people: how many, their sum and the sum of their squares. Those without
    /// a value count as zero.
    pub fn of(people: u64, sum: f64, squares: f64) -> Self {
        if people == 0 {
            return Self::default();
        }
        let n = people as f64;
        let mean = sum / n;
        // Rounding can make this a little less than zero.
        let spread = (squares / n - mean * mean).max(0.0);
        let variance = if people > 1 {
            spread * n / (n - 1.0)
        } else {
            0.0
        };
        Self {
            people,
            mean,
            variance,
        }
    }

    fn error(&self) -> f64 {
        self.variance / self.people as f64
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Comparison {
    /// Difference to control as a share of it, with its interval. Unknown when control is zero.
    pub lift: Option<(f64, f64, f64)>,
    /// Difference to control, with its interval.
    pub difference: (f64, f64, f64),
    /// Chance that the mean of the group is above that of control.
    pub above: f64,
}

/// Compares a group with control, or says that there is too little data.
pub fn compare(group: Sample, control: Sample, conversions: bool) -> Option<Comparison> {
    let enough = |one: Sample| {
        one.people >= PEOPLE && (!conversions || one.mean * one.people as f64 >= CONVERSIONS)
    };
    if !enough(group) || !enough(control) {
        return None;
    }
    let difference = group.mean - control.mean;
    let error = (group.error() + control.error()).sqrt();
    if error == 0.0 {
        return None;
    }
    let around = |middle: f64, error: f64| (middle, middle - WIDTH * error, middle + WIDTH * error);
    // The interval of a ratio after Fieller. It includes zero exactly when that of the difference
    // does, so both say the same. It needs a control well above zero.
    let base = control.mean;
    let lift = (base.abs() > 3.0 * control.error().sqrt()).then(|| {
        let square = |one: Sample| one.mean * one.mean - WIDTH * WIDTH * one.error();
        let (product, scale) = (group.mean * base, square(control));
        let reach = (product * product - scale * square(group)).max(0.0).sqrt();
        let end = |reach: f64| base.signum() * ((product + reach) / scale - 1.0);
        let (one, other) = (end(-reach), end(reach));
        (difference / base.abs(), one.min(other), one.max(other))
    });
    Some(Comparison {
        lift,
        difference: around(difference, error),
        above: normal(difference / error),
    })
}

/// Chance to see groups at least this far from the planned split if it works as planned.
pub fn split_chance(people: &[u64], weights: &[f64]) -> f64 {
    let all: u64 = people.iter().sum();
    let total: f64 = weights.iter().sum();
    if all == 0 || total <= 0.0 || people.len() < 2 {
        return 1.0;
    }
    let distance: f64 = people
        .iter()
        .zip(weights)
        .map(|(&found, weight)| {
            let expected = all as f64 * weight / total;
            (found as f64 - expected).powi(2) / expected
        })
        .sum();
    upper_gamma((people.len() - 1) as f64 / 2.0, distance / 2.0)
}

/// Area of the normal distribution below `z`.
fn normal(z: f64) -> f64 {
    let tail = upper_gamma(0.5, z * z / 2.0) / 2.0;
    if z > 0.0 { 1.0 - tail } else { tail }
}

/// The regularised upper incomplete gamma function Q(a, x), by its series or its continued
/// fraction, whichever converges faster.
fn upper_gamma(a: f64, x: f64) -> f64 {
    if x <= 0.0 {
        return 1.0;
    }
    let scale = (a * x.ln() - x - ln_gamma(a)).exp();
    if x < a + 1.0 {
        let (mut term, mut sum) = (1.0 / a, 1.0 / a);
        for n in 1..500 {
            term *= x / (a + f64::from(n));
            sum += term;
            if term < sum * 1e-16 {
                break;
            }
        }
        return (1.0 - sum * scale).clamp(0.0, 1.0);
    }
    let mut b = x + 1.0 - a;
    let mut c = 1.0 / f64::MIN_POSITIVE;
    let mut d = 1.0 / b;
    let mut fraction = d;
    for n in 1..500 {
        let n = f64::from(n);
        let factor = -n * (n - a);
        b += 2.0;
        d = 1.0 / (factor * d + b);
        c = b + factor / c;
        fraction *= d * c;
        if (d * c - 1.0).abs() < 1e-16 {
            break;
        }
    }
    (scale * fraction).clamp(0.0, 1.0)
}

/// Logarithm of the gamma function for a multiple of one half, which is all that is needed.
fn ln_gamma(a: f64) -> f64 {
    let mut value = if a.fract() == 0.0 {
        0.0
    } else {
        std::f64::consts::PI.sqrt().ln()
    };
    let mut at = if a.fract() == 0.0 { 1.0 } else { 0.5 };
    while at < a {
        value += f64::ln(at);
        at += 1.0;
    }
    value
}

#[cfg(test)]
mod tests {
    use super::*;

    fn near(a: f64, b: f64, off: f64) {
        assert!((a - b).abs() <= off, "{a} is not {b}");
    }

    /// Expected values are from other methods: `erfc` and closed forms in Python.
    #[test]
    fn distributions_agree_with_other_implementations() {
        for (z, area) in [
            (-3.0, 0.001_349_898_031_630_103_5),
            (-1.0, 0.158_655_253_931_457_07),
            (0.0, 0.5),
            (0.5, 0.691_462_461_274_013),
            (1.96, 0.975_002_104_851_779_6),
            (4.0, 0.999_968_328_758_166_9),
        ] {
            near(normal(z), area, 1e-13);
        }
        let chance = |degrees: f64, x: f64| upper_gamma(degrees / 2.0, x / 2.0);
        near(chance(1.0, 3.84), 0.050_043_521_248_705_08, 1e-13);
        near(chance(2.0, 10.0), 0.006_737_946_999_085_467, 1e-13);
        near(chance(3.0, 0.5), 0.918_891_411_654_675_8, 1e-13);
        near(chance(3.0, 12.0), 0.007_383_160_505_359_771, 1e-13);
    }

    #[test]
    fn groups_are_compared_with_control() {
        let of = |people: u64, count: f64| Sample::of(people, count, count);
        let found = compare(of(1_000, 120.0), of(1_000, 100.0), true).unwrap();
        near(found.difference.0, 0.02, 1e-12);
        near(found.difference.1, -0.007_425_198_026_898_283, 1e-12);
        near(found.difference.2, 0.047_425_198_026_898_26, 1e-12);
        near(found.above, 0.923_543_313_348_076, 1e-12);
        let lift = found.lift.unwrap();
        near(lift.0, 0.2, 1e-12);
        near(lift.1, -0.066_068_171_264_334_62, 1e-12);
        near(lift.2, 0.552_104_254_512_604, 1e-12);
        // Too few people, too few conversions, and nothing that differs between people.
        assert_eq!(compare(of(49, 20.0), of(1_000, 100.0), true), None);
        assert_eq!(compare(of(1_000, 4.0), of(1_000, 100.0), true), None);
        assert_eq!(compare(of(100, 0.0), of(100, 0.0), false), None);
        // A share of nearly nothing says nothing.
        assert_eq!(
            compare(of(1_000, 9.0), of(1_000, 5.0), true).unwrap().lift,
            None
        );
    }

    #[test]
    fn a_wrong_split_is_noticed() {
        let even = [5_000.0, 5_000.0];
        assert!(split_chance(&[5_050, 4_950], &even) > 0.3);
        assert!(split_chance(&[5_300, 4_700], &even) < 0.001);
        assert!(split_chance(&[9_000, 1_000], &[9_000.0, 1_000.0]) > 0.99);
        assert_eq!(split_chance(&[0, 0], &even), 1.0);
    }

    /// Two groups that behave the same differ about once in 20 times, and the interval has the
    /// real difference about 19 times.
    #[test]
    fn experiments_without_a_difference_rarely_find_one() {
        let mut state = 42_u64;
        let mut random = || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state >> 11) as f64 / (1_u64 << 53) as f64
        };
        let mut sample = |chance: f64| {
            let count = (0..1_000).filter(|_| random() < chance).count() as f64;
            Sample::of(1_000, count, count)
        };
        let runs = 2_000;
        let (mut found, mut missed) = (0, 0);
        for _ in 0..runs {
            let both = compare(sample(0.1), sample(0.1), true).unwrap();
            let clear = |(_, low, high): (f64, f64, f64)| low > 0.0 || high < 0.0;
            assert_eq!(both.lift.map(clear), Some(clear(both.difference)));
            found += i32::from(clear(both.difference));
            let real = compare(sample(0.13), sample(0.1), true).unwrap().difference;
            missed += i32::from(real.1 > 0.03 || real.2 < 0.03);
        }
        for count in [found, missed] {
            near(f64::from(count) / f64::from(runs), 0.05, 0.015);
        }
    }
}
