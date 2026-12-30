#pragma once
// Include ../train22/game.hpp or ../equity.cpp first for the shared rank evaluator.
#include "features.hpp"
#include "book.hpp"

namespace cluster23 {
inline const Code* codes(int n) {
  switch(n) {
    case 2:return book2;
    case 3:return book3;
    case 4:return book4;
    case 5:return book5;
    case 6:return book6;
    default:return nullptr;
  }
}
// Inputs are trusted rank-major card IDs. A post-discard triple contains
// the player's exposed card. Both pre-discard and post-discard inputs
// accept any permutation of the three private cards.
inline int lookup(const int* triple,const int* board,int n,int* order=nullptr) {
  if(n<2 || n>6) return -1;
  Visible v(triple,board,n);
  auto m=closest(features(v,n),codes(n),n);
  if(n<=3 && order)
    for(int j=0;j<3;j++) order[j]=v.original[combinations[m.perm][j]];
  return m.id;
}
} // namespace cluster23
