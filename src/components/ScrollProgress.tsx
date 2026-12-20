"use client";

import { motion, useScroll, useSpring } from "framer-motion";

export default function ScrollProgress() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 200,
    damping: 32,
    mass: 0.4,
  });

  return (
    <motion.div
      aria-hidden="true"
      style={{ scaleX }}
      className="fixed top-[var(--promo-h,0px)] left-0 right-0 z-[60] h-0.5 origin-left bg-gradient-to-r from-gold via-gold-light to-gold pointer-events-none"
    />
  );
}
