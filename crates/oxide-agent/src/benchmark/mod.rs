//! Benchmarks (Phase 37): the built-in task suite ([`kit`]), the scorer ([`score`]) and the
//! runner ([`runner`]) that resets the workspace, starts a run's chat, follows it and scores
//! it.

pub mod kit;
mod runner;
pub mod score;

pub use runner::{BenchmarkSink, Benchmarks, NoBenchmarkSink, PROJECT_NAME};
