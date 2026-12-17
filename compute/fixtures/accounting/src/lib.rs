//! Fixture compute module used by the liveness tests.

use joinbud_compute::{Buffer, ComputeType, export};
use serde::{Deserialize, Serialize};

/// Inputs to the checked integer multiplication used by this compute example.
#[derive(Serialize, Deserialize, ComputeType)]
#[serde(rename_all = "camelCase")]
pub struct TotalInput {
    /// Unsigned item count, represented as a checked uint32 in the TS bridge.
    pub quantity: u32,
    /// Signed per-item amount in minor currency units; transported as TS bigint.
    pub unit_price_minor: i64,
}

/// Checked result expressed in the same minor currency units as the input.
#[derive(Serialize, Deserialize, ComputeType, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TotalOutput {
    /// Signed 64-bit product; transported exactly rather than rounded to JS number.
    pub total_minor: i64,
}

/// Multiplies quantity by unit price without silently wrapping on overflow.
///
/// # Errors
/// Returns `Err("overflow")` when the product cannot be represented as an i64.
#[export]
pub fn calculate_total(input: TotalInput) -> Result<TotalOutput, String> {
    checked(input.unit_price_minor, i64::from(input.quantity))
        .map(|total_minor| TotalOutput { total_minor })
        .ok_or_else(|| "overflow".to_owned())
}

/// Arithmetic mean of the values, or zero for an empty list.
#[export]
pub fn calculate_average(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    values.iter().sum::<f64>() / values.len() as f64
}

// Data kept inside the module between calls. It lives in one instance: the calling thread and
// the worker each have their own, and a replaced instance starts empty.
static KEPT: std::sync::Mutex<Vec<f64>> = std::sync::Mutex::new(Vec::new());

/// Keep these values inside the module for later calls, replacing any kept before.
#[export]
pub fn keep_values(values: &[f64]) -> u32 {
    let mut kept = KEPT.lock().unwrap();
    *kept = values.to_vec();
    kept.len() as u32
}

/// Arithmetic mean of the kept values, or zero when none are kept. Nothing is copied in.
#[export]
pub fn kept_average() -> f64 {
    calculate_average(&KEPT.lock().unwrap())
}

/// One value of every supported kind, for the contract tests.
#[derive(ComputeType, Debug, PartialEq)]
pub struct Sample {
    /// A boolean.
    pub flag: bool,
    /// An unsigned 8-bit integer.
    pub small: u8,
    /// A signed 32-bit integer.
    pub signed: i32,
    /// A signed 64-bit integer.
    pub big: i64,
    /// An unsigned 64-bit integer.
    pub huge: u64,
    /// A double.
    pub ratio: f64,
    /// A single-precision float.
    pub single: f32,
    /// Text.
    pub label: String,
    /// Raw bytes.
    pub data: Vec<u8>,
    /// A value that may be absent.
    pub maybe: Option<i16>,
    /// A list whose items may be absent.
    pub list: Vec<Option<String>>,
    /// A record inside a record.
    pub nested: TotalOutput,
}

/// Returns its argument unchanged.
#[export]
pub fn echo(sample: Sample) -> Sample {
    sample
}

/// How a price is reduced.
#[derive(Serialize, Deserialize, ComputeType, Debug, PartialEq)]
#[serde(rename_all_fields = "camelCase")]
pub enum Discount {
    /// No reduction.
    None,
    /// A fixed amount off, in minor units.
    Fixed {
        /// Amount to subtract.
        amount_minor: i64,
    },
    /// A share of the price, in hundredths of a percent.
    Percent {
        /// 2,500 is 25%.
        basis_points: u32,
    },
}

/// Why a discount could not be applied.
#[derive(ComputeType, Debug, PartialEq)]
pub enum DiscountError {
    /// The discount is larger than the price.
    BelowZero {
        /// What the price would have become.
        result: i64,
    },
    /// More than 100%.
    TooLarge,
}

/// Applies a discount to a price, returning the new price and the discount it used.
///
/// # Errors
/// A [`DiscountError`] when the discount does not fit the price.
#[export]
pub fn discounted(price: i64, discount: Discount) -> Result<i64, DiscountError> {
    let result = match discount {
        Discount::None => price,
        Discount::Fixed { amount_minor } => price - amount_minor,
        Discount::Percent { basis_points } if basis_points > 10_000 => {
            return Err(DiscountError::TooLarge);
        }
        Discount::Percent { basis_points } => price - price * i64::from(basis_points) / 10_000,
    };
    if result < 0 {
        Err(DiscountError::BelowZero { result })
    } else {
        Ok(result)
    }
}

/// A figure, to exercise enum variants with positional fields.
#[derive(ComputeType, Debug, PartialEq)]
pub enum Figure {
    /// A circle of this radius.
    Circle(f64),
    /// A rectangle of this width and height.
    Rect(f64, f64),
    /// Nothing.
    Empty,
    /// Text with no area. Its field shares a name with the encoder's own buffer.
    Label {
        /// The text.
        out: String,
    },
}

/// Area of a figure.
#[export]
pub fn area(figure: Figure) -> f64 {
    match figure {
        Figure::Circle(radius) => core::f64::consts::PI * radius * radius,
        Figure::Rect(width, height) => width * height,
        Figure::Empty | Figure::Label { .. } => 0.0,
    }
}

/// Every value multiplied by `factor`. Both lists are typed arrays in TypeScript.
#[export]
pub fn scaled(values: Buffer<f64>, factor: f64) -> Buffer<f64> {
    values
        .iter()
        .map(|value| value * factor)
        .collect::<Vec<_>>()
        .into()
}

/// A labelled set of codes with length limits, to exercise `#[compute(max = N)]`.
#[derive(ComputeType, Debug, PartialEq)]
pub struct Tagged {
    /// At most eight bytes of UTF-8.
    #[compute(max = 8)]
    pub tag: String,
    /// At most three codes.
    #[compute(max = 3)]
    pub codes: Vec<u16>,
}

/// How many names and codes were given, within their limits.
#[export]
pub fn tally(#[compute(max = 4)] names: Vec<String>, tagged: Tagged) -> u32 {
    (names.len() + tagged.codes.len() + tagged.tag.len()) as u32
}

/// Multiplies a 64-bit value by a factor, failing on overflow.
///
/// # Errors
/// Returns `Err("overflow")` when the product does not fit in an i64.
#[export]
pub fn scale(value: i64, factor: u32) -> Result<i64, String> {
    checked(value, i64::from(factor)).ok_or_else(|| "overflow".to_owned())
}

/// Burns CPU for `rounds` iterations and returns a checksum, to exercise background execution.
#[export]
pub fn spin(rounds: u32) -> u64 {
    let mut state = 0x9E37_79B9_7F4A_7C15u64;
    for round in 0..rounds {
        state = (state ^ u64::from(round))
            .wrapping_mul(0x0000_0100_0000_01B3)
            .rotate_left(17);
    }
    state
}

/// Always panics, to show how a trap is reported.
#[export]
pub fn explode(code: u32) -> u32 {
    panic!("fixture panic {code}")
}

// A-34: a native helper no TypeScript imports. It ships because a retained export calls it.
fn checked(price: i64, quantity: i64) -> Option<i64> {
    price.checked_mul(quantity)
}

/// Not eligible: no `#[export]`, so no binding is generated for it.
pub fn internal_report() -> u32 {
    7
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn total_is_checked() {
        let ok = calculate_total(TotalInput {
            quantity: 2,
            unit_price_minor: 500,
        });
        assert_eq!(ok.map(|t| t.total_minor), Ok(1000));
        let overflow = calculate_total(TotalInput {
            quantity: 2,
            unit_price_minor: i64::MAX,
        });
        assert_eq!(overflow.map(|t| t.total_minor), Err("overflow".to_owned()));
        assert_eq!(calculate_average(&[1.0, 3.0]), 2.0);
    }

    #[test]
    fn a_field_longer_than_its_limit_is_refused_when_decoding() {
        use joinbud_compute::{Reader, Wire, WireError};
        let mut bytes = Vec::new();
        "123456789".to_owned().put(&mut bytes);
        Vec::<u16>::new().put(&mut bytes);
        assert_eq!(
            Tagged::take(&mut Reader::new(&bytes)),
            Err(WireError::Invalid("`tag`: longer than 8"))
        );
        let mut figure = Vec::new();
        Figure::Rect(2.0, 3.0).put(&mut figure);
        assert_eq!(
            Figure::take(&mut Reader::new(&figure)),
            Ok(Figure::Rect(2.0, 3.0))
        );
    }
}
