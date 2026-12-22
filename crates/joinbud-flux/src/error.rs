use std::fmt;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FluxErrorKind {
    InvalidRequest,
    PolicyViolation,
    ResourceLimit,
    Aborted,
    Timeout,
    Network,
    OutcomeUnknown,
}

impl FluxErrorKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::InvalidRequest => "INVALID_REQUEST",
            Self::PolicyViolation => "POLICY_VIOLATION",
            Self::ResourceLimit => "RESOURCE_LIMIT",
            Self::Aborted => "ABORTED",
            Self::Timeout => "TIMEOUT",
            Self::Network => "NETWORK",
            Self::OutcomeUnknown => "OUTCOME_UNKNOWN",
        }
    }
}

/// A request failure with a redacted message and a conservative write outcome.
#[derive(Debug)]
pub struct FluxError {
    kind: FluxErrorKind,
    message: &'static str,
    may_have_executed: bool,
}

impl FluxError {
    pub const fn kind(&self) -> FluxErrorKind {
        self.kind
    }

    pub const fn may_have_executed(&self) -> bool {
        self.may_have_executed
    }

    pub(crate) const fn new(
        kind: FluxErrorKind,
        message: &'static str,
        may_have_executed: bool,
    ) -> Self {
        Self {
            kind,
            message,
            may_have_executed,
        }
    }

    pub(crate) const fn invalid_origin() -> Self {
        Self::new(
            FluxErrorKind::PolicyViolation,
            "Expected an HTTPS origin",
            false,
        )
    }

    pub(crate) const fn policy(message: &'static str) -> Self {
        Self::new(FluxErrorKind::PolicyViolation, message, false)
    }

    pub(crate) const fn limit(message: &'static str, may_have_executed: bool) -> Self {
        Self::new(FluxErrorKind::ResourceLimit, message, may_have_executed)
    }

    pub(crate) const fn aborted(may_have_executed: bool) -> Self {
        Self::new(
            FluxErrorKind::Aborted,
            "Request was cancelled",
            may_have_executed,
        )
    }

    pub(crate) fn transport(error: reqwest::Error, mutation: bool) -> Self {
        let may_have_executed = mutation && !error.is_connect();
        if error.is_timeout() {
            return Self::new(
                FluxErrorKind::Timeout,
                "Request deadline expired",
                may_have_executed,
            );
        }
        if may_have_executed {
            return Self::new(
                FluxErrorKind::OutcomeUnknown,
                "Request outcome is unknown",
                true,
            );
        }
        Self::new(FluxErrorKind::Network, "HTTPS request failed", false)
    }
}

impl fmt::Display for FluxError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.message)
    }
}

impl std::error::Error for FluxError {}
