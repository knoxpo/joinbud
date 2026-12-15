//! Fixture compute module used by the liveness tests.

use joinbud_compute::{ComputeType, export};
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
#[derive(Serialize, Deserialize, ComputeType)]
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
pub fn calculate_average(values: Vec<f64>) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    values.iter().sum::<f64>() / values.len() as f64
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
        assert_eq!(calculate_average(vec![1.0, 3.0]), 2.0);
    }
}
