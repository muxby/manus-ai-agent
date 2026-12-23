import { expect,it } from 'vitest';
import { nextPermissionFocus } from '../../src/components/layout/permissionFocus';

it('enters and wraps the permission control order in both directions',()=>{
  expect(nextPermissionFocus(-1,4,false)).toBe(0);
  expect(nextPermissionFocus(-1,4,true)).toBe(3);
  expect(nextPermissionFocus(3,4,false)).toBe(0);
  expect(nextPermissionFocus(0,4,true)).toBe(3);
  expect(nextPermissionFocus(1,4,false)).toBe(2);
  expect(nextPermissionFocus(1,4,true)).toBe(0);
  expect(nextPermissionFocus(0,1,false)).toBe(0);
});
it('handles the neutral heading and empty/invalid control lists without targeting a different element',()=>{
  expect(nextPermissionFocus(100,2,false)).toBe(0);
  expect(nextPermissionFocus(NaN,2,true)).toBe(1);
  for(const bad of [0,-1,1.5,NaN,Infinity]) expect(nextPermissionFocus(0,bad,false)).toBe(-1);
});
