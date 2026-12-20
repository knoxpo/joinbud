//! Order pricing for the orders desk.

use joinbud_compute::export;

/// Order total in cents: the quantity times the unit price.
///
/// # Errors
/// Returns `"overflow"` when the total does not fit in a `u32`.
#[export]
pub fn subtotal(quantity: u32, unit_price_cents: u32) -> Result<u32, String> {
    quantity
        .checked_mul(unit_price_cents)
        .ok_or_else(|| "overflow".to_owned())
}
