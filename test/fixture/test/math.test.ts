import { describe, it, expect } from 'vitest';
import { add, subtract, multiply, divide, isEven, factorial } from '../src/math.js';

describe('math', () => {
  describe('add', () => {
    it('adds two positive numbers', () => {
      expect(add(2, 3)).toBe(5);
    });
    
    it('adds negative numbers', () => {
      expect(add(-1, -2)).toBe(-3);
    });
  });
  
  describe('subtract', () => {
    it('subtracts two numbers', () => {
      expect(subtract(5, 3)).toBe(2);
    });
  });
  
  describe('multiply', () => {
    it('multiplies two numbers', () => {
      expect(multiply(3, 4)).toBe(12);
    });
  });
  
  describe('divide', () => {
    it('divides two numbers', () => {
      expect(divide(10, 2)).toBe(5);
    });
    
    it('throws on division by zero', () => {
      expect(() => divide(5, 0)).toThrow('Division by zero');
    });
  });
  
  describe('isEven', () => {
    it('returns true for even numbers', () => {
      expect(isEven(2)).toBe(true);
      expect(isEven(4)).toBe(true);
    });
    
    it('returns false for odd numbers', () => {
      expect(isEven(1)).toBe(false);
      expect(isEven(3)).toBe(false);
    });
  });
  
  describe('factorial', () => {
    it('returns 1 for 0', () => {
      expect(factorial(0)).toBe(1);
    });
    
    it('returns 1 for 1', () => {
      expect(factorial(1)).toBe(1);
    });
    
    it('calculates factorial for positive numbers', () => {
      expect(factorial(5)).toBe(120);
    });
    
    it('throws for negative numbers', () => {
      expect(() => factorial(-1)).toThrow('Factorial of negative number');
    });
  });
});