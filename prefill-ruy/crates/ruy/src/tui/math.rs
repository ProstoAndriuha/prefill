#[cfg(test)]
mod tests {
    use super::render_latex_math;

    #[test]
    fn renders_fractions_roots_greek_and_scripts() {
        assert_eq!(render_latex_math(r"\frac{a + b}{2}"), "(a + b)/2");
        assert_eq!(render_latex_math(r"x^2 + y_i \le \infty"), "x² + yᵢ ≤ ∞");
        assert_eq!(render_latex_math(r"\sqrt{x^2 + 1}"), "√(x² + 1)");
        assert_eq!(
            render_latex_math(r"\sum_{i=0}^{n} \alpha_i \to \beta"),
            "∑ᵢ₌₀ⁿ αᵢ → β"
        );
    }
}
mod layout;
pub use layout::*;
mod symbols;
use symbols::*;
