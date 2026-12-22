// Private shim module for internal test helpers and one-off behavior flags.
// Kept out of the public module list to avoid naming collisions with the
// frontend bridge and with any future crate that re-exports a public mod.
//
// If you need to add a new internal helper here, keep it private unless a
// command wrapper genuinely needs to call it through a pub use in lib.rs.
