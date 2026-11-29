/** Whether the device's main pointer is a finger (phones, tablets). */
export const isTouchDevice = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;
