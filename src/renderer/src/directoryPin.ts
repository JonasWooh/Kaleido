/**
 * 直播列表's mode row (LiveDirectory.tsx) sticks one pixel past the scroller's edge (see `.directory-modes`), so being
 * above the edge means it is pinned, once the list has moved. Unmoved, in the focus navigation it is above the edge
 * already: its negative top margin is a pixel or two more than that box's padding, and taking that for pinned drew the
 * pinned shadow at rest and kept a screen of blank space under every list switched to there.
 */
export const pinnedRow = (rowTop: number, edge: number, scrollTop: number): boolean => scrollTop > 0 && rowTop < edge
