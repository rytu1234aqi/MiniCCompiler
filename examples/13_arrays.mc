// 数组按引用传参，交换会写回 main 的数组
void swap(int a[], int i, int j) {
    int temp = a[i];
    a[i] = a[j];
    a[j] = temp;
}

void sort(int a[], int n) {
    for (int end = n - 1; end > 0; --end) {
        for (int i = 0; i < end; i++) {
            if (a[i] > a[i + 1])
                swap(a, i, i + 1);
        }
    }
}

int main() {
    int data[] = {7, 2, 9, 1, 5};
    sort(data, 5);
    for (int i = 0; i < 5; ++i)
        print(data[i]);
    return data[0];
}
