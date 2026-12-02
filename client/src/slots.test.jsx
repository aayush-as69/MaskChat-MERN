import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SlotEditor } from './ui.jsx';

describe('SlotEditor', () => {
  it('adds a valid slot and rejects an end before the start', () => {
    const onChange = vi.fn();
    render(<SlotEditor label="Weekly availability" value={[]} onChange={onChange} />);
    fireEvent.click(screen.getByText('Add slot'));
    expect(onChange).toHaveBeenCalledWith([{ day: 1, start: 1080, end: 1200 }]);
    fireEvent.change(screen.getByLabelText('End time'), { target: { value: '17:00' } });
    fireEvent.click(screen.getByText('Add slot'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert').textContent).toMatch(/after the start/);
  });
  it('lists and removes slots', () => {
    const onChange = vi.fn();
    render(<SlotEditor label="Weekly availability" value={[{ day: 2, start: 600, end: 660 }]} onChange={onChange} />);
    expect(screen.getByText('Tue 10:00–11:00')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Remove Tue 10:00'));
    expect(onChange).toHaveBeenCalledWith([]);
  });
});
