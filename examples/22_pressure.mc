// 12 个参数同时活跃。比较 8 个和 2 个寄存器下的栈帧
int total(int a, int b, int c, int d, int e, int f,
          int g, int h, int i, int j, int k, int l) {
    int low = a + b + c + d;
    int mid = e + f + g + h;
    int high = i + j + k + l;
    return low + mid + high;
}

int main() {
    int answer = total(1, 2, 3, 4, 5, 6,
                       7, 8, 9, 10, 11, 12);
    print(answer);
    return answer;
}
