// 先收集签名，允许调用写在后面的函数
bool even(int n) {
    if (n == 0) return true;
    return odd(n - 1);
}

bool odd(int n) {
    if (n == 0) return false;
    return even(n - 1);
}

int main() {
    bool flags[4];
    for (int i = 0; i < 4; i++) {
        flags[i] = even(i);
        print(flags[i]);
    }
    return 0;
}
